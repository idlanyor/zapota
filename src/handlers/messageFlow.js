import { isParticipantAdmin } from '../lib/groupRoles.js';
import { pickedOption } from '../lib/pollVote.js';
import { jidNormalizedUser } from '../wa/helpers.js';
import { createHash } from 'crypto';
import { settings } from '../config/settings.js';
import { onSettingsCleared } from '../services/settingsService.js';
import { pollRepo } from '../database/repos/pollRepo.js';
import { getMessage } from '../lib/msgStore.js';
import { generateAIResponse } from '../lib/ai.js';
import NodeCache from 'node-cache';
import { initAfkCache, getAfk, removeAfk, formatAfkDuration } from '../services/afkService.js';
import logger from '../utils/logger.js';
import { isAddressedToBot, stripBotMentions } from '../lib/botMention.js';

import { env } from '../config/env.js';
initAfkCache().catch(() => {});

const requiredGroupParticipantsCache = new NodeCache({ stdTTL: 300, checkperiod: 300 });

const addJidVariants = (bucket, jid) => {
    if (!jid || typeof jid !== 'string') return;
    bucket.add(jid);

    const normalized = jidNormalizedUser(jid);
    if (normalized) bucket.add(normalized);

    const userPart = jid.split('@')[0];
    if (userPart) bucket.add(userPart);
};

// Bot/group settings caches live in the settings service; re-exported here
// for existing importers. This module only owns the participants cache.
export {
    getCachedSettings,
    getGroupSettings,
    clearSettingsCache,
} from '../services/settingsService.js';
onSettingsCleared(() => requiredGroupParticipantsCache.flushAll());

/**
 * NodeCache menghapus entry expired lewat stdTTL/checkperiod.
 */
export const cleanupCaches = () => 0;

export const getRequiredGroupParticipants = async (sock, groupJid, forceRefresh = false) => {
    const now = Date.now();
    if (!forceRefresh) {
        const cached = requiredGroupParticipantsCache.get(groupJid);
        if (cached) return cached;
    }

    const groupMetadata = await sock.groupMetadata(groupJid);
    const participants = new Set();
    for (const participant of groupMetadata.participants) {
        addJidVariants(participants, participant.id);
        addJidVariants(participants, participant.lid);
    }
    requiredGroupParticipantsCache.set(groupJid, participants);
    return participants;
};

export const handlePreProcessing = async (sock, m, groupData, isOwner) => {
    if (!m.isGroup || isOwner || m.key.fromMe) return false;

    if (groupData?.antilink) {
        const linkRegex = /chat.whatsapp.com\/(?:invite\/)?([0-9A-Za-z]{20,26})/i;
        if (linkRegex.test(m.body)) {
            await sock.sendMessage(m.chat, { delete: m.key });
            await m.reply(
                `*── 「 ANTI LINK 」 ──*\n\nMaaf @${m.sender.split('@')[0]}, link grup dilarang!`,
                { mentions: [m.sender] }
            );
            return true;
        }
    }

    if (groupData?.antiviewonce && m.isViewOnce && (m.isImage || m.isVideo || m.isAudio)) {
        const buffer = await m.download();
        const caption = `*── 「 ANTI VIEWONCE 」 ──*\n\nDari @${m.sender.split('@')[0]}${m.msg?.caption ? `\n\n${m.msg.caption}` : ''}`;
        const content = m.isImage
            ? { image: buffer, caption }
            : m.isVideo
              ? { video: buffer, caption }
              : { audio: buffer, mimetype: m.msg?.mimetype || 'audio/mp4' };
        await sock.sendMessage(m.chat, { ...content, mentions: [m.sender] }, { quoted: m });
        return true;
    }

    if (groupData?.antimedia && (m.isImage || m.isVideo || m.isAudio || m.isSticker || m.isDocument)) {
        const participants = (await sock.groupMetadata(m.chat)).participants || [];
        if (!isParticipantAdmin(participants, m.sender)) {
            await sock.sendMessage(m.chat, { delete: m.key });
            await m.reply(
                `*── 「 ANTI MEDIA 」 ──*\n\nMaaf @${m.sender.split('@')[0]}, kirim media dilarang di grup ini!`,
                { mentions: [m.sender] }
            );
            return true;
        }
    }

    if (groupData?.antitoxic) {
        const toxicWords = ['anjing', 'babi', 'monyet', 'memek', 'kontol', 'ajg', 'kntl', 'peler'];
        if (toxicWords.some((word) => m.body.toLowerCase().includes(word))) {
            await sock.sendMessage(m.chat, { delete: m.key });
            await m.reply(`*── 「 ANTI TOXIC 」 ──*\n\nJaga ucapanmu @${m.sender.split('@')[0]}!`, {
                mentions: [m.sender],
            });
            return true;
        }
    }

    if (m.mtype === 'editedMessage') {
        const original = getMessage(m.key.id);
        const newText =
            m.message.editedMessage.message.conversation ||
            m.message.editedMessage.message.extendedTextMessage?.text;
        if (original && original.body !== newText) {
            await m.reply(
                `*── 「 PESAN DIEDIT 」 ──*\n\n*Dari:* @${m.sender.split('@')[0]}\n*Sebelum:* ${original.body}\n*Sesudah:* ${newText}`,
                { mentions: [m.sender] }
            );
        }
        return true;
    }

    return false;
};

export const handleAfk = async (sock, m, usedPrefix) => {
    if (!m || !m.sender) return;

    // 1. Cek apakah pengirim pesan sendiri sebelumnya sedang AFK
    const isAfkCommand =
        usedPrefix &&
        ['afk', 'setafk', 'away'].some((cmd) =>
            m.body?.slice(usedPrefix.length).trim().toLowerCase().startsWith(cmd)
        );

    if (!isAfkCommand) {
        const senderAfk = await removeAfk(m.sender);
        if (senderAfk) {
            const duration = formatAfkDuration(Date.now() - senderAfk.time);
            await m.reply(
                `👋 *SELAMAT DATANG KEMBALI!*\n\n` +
                    `@${m.sender.split('@')[0]} telah berhenti AFK.\n` +
                    `⏱️ *Durasi AFK:* ${duration}\n` +
                    `📝 *Alasan sebelumnya:* ${senderAfk.reason}`,
                { mentions: [m.sender] }
            );
        }
    }

    // 2. Cek apakah pesan me-mention atau me-reply orang yang sedang AFK
    const targets = new Set();
    if (m.mentionedJid && Array.isArray(m.mentionedJid)) {
        for (const jid of m.mentionedJid) targets.add(jid);
    }
    if (m.quoted?.sender && m.quoted.sender !== m.sender) {
        targets.add(m.quoted.sender);
    }

    for (const targetJid of targets) {
        if (targetJid === m.sender) continue;
        const targetAfk = getAfk(targetJid);
        if (targetAfk) {
            const duration = formatAfkDuration(Date.now() - targetAfk.time);
            await m.reply(
                `💤 *PENGINGAT AFK* 💤\n\n` +
                    `Pengguna @${targetJid.split('@')[0]} sedang AFK!\n` +
                    `📝 *Alasan:* ${targetAfk.reason}\n` +
                    `⏰ *Sejak:* ${duration} yang lalu`,
                { mentions: [targetJid] }
            );
        }
    }
};

export const handleSpecialMessages = async (sock, m) => {
    if (m.mtype === 'pollUpdateMessage') await handlePollUpdate(sock, m);
};

const handlePollUpdate = async (sock, m) => {
    try {
        const pollUpdate = m.message.pollUpdateMessage;
        const pollId = pollUpdate.pollCreationMessageKey.id;
        const pollData = await pollRepo.findByPollId(pollId);
        if (!pollData) return;

        const voterJid = jidNormalizedUser(m.sender);
        let selectedOptionName;

        if (pollUpdate.selectedOptionNames?.length > 0) {
            const zapoSelectedOptionName = pollUpdate.selectedOptionNames[0];
            selectedOptionName = pollData.options.includes(zapoSelectedOptionName)
                ? zapoSelectedOptionName
                : undefined;
        } else if (pollUpdate.vote?.selectedOptions) {
            selectedOptionName = pickedOption(pollUpdate, pollData.options);
        } else {
            const meJid = jidNormalizedUser(sock.user.id);
            const meLid = sock.user.lid ? jidNormalizedUser(sock.user.lid) : meJid;
            const pollCreatorJid = pollUpdate.pollCreationMessageKey.fromMe
                ? meLid
                : jidNormalizedUser(
                      pollUpdate.pollCreationMessageKey.participant ||
                          pollUpdate.pollCreationMessageKey.remoteJid
                  );

            let vote;
            try {
                const { decryptPollVote } = await import('baileys');
                vote = decryptPollVote(pollUpdate.vote, {
                    pollCreatorJid,
                    pollMsgId: pollId,
                    pollEncKey: pollData.messageSecret,
                    voterJid,
                });
            } catch (e) {
                if (
                    pollUpdate.pollCreationMessageKey.fromMe &&
                    pollCreatorJid === meLid &&
                    meLid !== meJid
                ) {
                    const { decryptPollVote } = await import('baileys');
                    vote = decryptPollVote(pollUpdate.vote, {
                        pollCreatorJid: meJid,
                        pollMsgId: pollId,
                        pollEncKey: pollData.messageSecret,
                        voterJid,
                    });
                }
            }

            if (vote?.selectedOptions?.length > 0) {
                const selectedHash = Buffer.from(vote.selectedOptions[0])
                    .toString('hex')
                    .toLowerCase();
                selectedOptionName = pollData.options.find(
                    (opt) =>
                        createHash('sha256').update(opt).digest('hex').toLowerCase() ===
                        selectedHash
                );
            }
        }

        if (selectedOptionName) {
            if (pollData.question.startsWith('CONFIRM_DELETE_SRV:')) {
                const ownerJid = jidNormalizedUser(settings.ownerNumber);
                const ownerLid = settings.ownerLid ? jidNormalizedUser(settings.ownerLid) : null;
                if (![ownerJid, ownerLid].includes(voterJid)) {
                    return sock.sendMessage(m.chat, {
                        text: '❌ Hanya Owner yang bisa memberikan konfirmasi ini.',
                    });
                }

                if (selectedOptionName === 'YA, HAPUS SEKARANG') {
                    const parts = pollData.question.split(':');
                    const pteroId = parts[1];
                    const force = parts.includes('FORCE');

                    await sock.sendMessage(m.chat, { react: { text: '⏳', key: m.key } });

                    try {
                        const { deleteServer } = await import('../services/pterodactyl.js');
                        const { removedFromDb } = await deleteServer(pteroId, { force });

                        await sock.sendMessage(m.chat, {
                            text: `✅ *SERVER BERHASIL DIHAPUS*\n\nID: ${pteroId}\nDB: ${removedFromDb ? 'Terhapus' : 'Tidak di DB'}`,
                        });
                        await sock.sendMessage(m.chat, { react: { text: '✅', key: m.key } });
                    } catch (err) {
                        await sock.sendMessage(m.chat, { react: { text: '❌', key: m.key } });
                        await sock.sendMessage(m.chat, {
                            text: `❌ Gagal menghapus server: ${err.message}`,
                        });
                    }
                } else {
                    await sock.sendMessage(m.chat, {
                        text: '❌ Penghapusan server dibatalkan.',
                    });
                }

                await pollRepo.remove(pollId);
                return;
            }

            await sock.sendMessage(m.chat, {
                text: `✅ *@${voterJid.split('@')[0]}* memilih *"${selectedOptionName}"*`,
                mentions: [voterJid],
            });
        }
    } catch {}
};

export const handleAutoAiPrivate = async (sock, m, botSettings, isOwner = false) => {
    if (!botSettings?.autoAiPrivate || m.isGroup || m.key.fromMe) return;

    const prefixes = [settings.prefix, ...(settings.prefixAliases || [])].filter(Boolean);
    if (m.body && prefixes.some((p) => m.body.trim().startsWith(p))) return;

    const isMedia = m.isImage;
    if (!(m.body || isMedia)) return;

    const textLength = m.body?.length || 50;
    const configuredDelay = Number(env.AUTO_AI_TYPING_DELAY_MS);
    // Reduced default delay: 10ms per char, min 100ms, max 1000ms (was 20ms, 300-2000ms)
    const typingDelay =
        Number.isFinite(configuredDelay) && configuredDelay >= 0
            ? configuredDelay
            : Math.min(Math.max(textLength * 10, 100), 1000);

    if (typingDelay > 0) {
        await new Promise((resolve) => setTimeout(resolve, typingDelay));
    }

    await sock.sendPresenceUpdate('composing', m.chat);

    let progressKey = null;
    try {
        let imageBuffer = null;
        let imageMime = null;

        if (isMedia) {
            imageBuffer = await m.download();
            imageMime = m.msg.mimetype || 'image/jpeg';
        }

        const prompt = m.body || 'Analyze this image.';
        const progressMessage = await m.reply('Sedang berpikir...');
        progressKey = progressMessage?.key || null;
        let lastEditAt = Date.now();
        const response = await generateAIResponse({
            sock,
            m,
            prompt,
            imageBuffer,
            imageMime,
            customSystemInstruction: botSettings.privateAiPersona,
            chatId: m.chat,
            isOwner,
            onTextDelta: async (partialText) => {
                const now = Date.now();
                if (!progressKey || now - lastEditAt < 1200 || !partialText.trim()) return;
                try {
                    await sock.sendMessage(m.chat, {
                        text: `${partialText.replace(/\*\*(.*?)\*\*/g, '*$1*')} ▒`,
                        edit: progressKey,
                    });
                    lastEditAt = now;
                } catch {}
            },
        });
        if (progressKey) {
            await sock.sendMessage(m.chat, { text: response, edit: progressKey });
        } else {
            await m.reply(response);
        }
        await sock.sendPresenceUpdate('paused', m.chat);
    } catch (e) {
        console.error('Auto-AI Private Error:', e);
        const errorText = `Error: ${e.message || 'Failed to process request'}`;
        if (progressKey) {
            await sock.sendMessage(m.chat, { text: errorText, edit: progressKey }).catch(() => {});
        }
    }
};

export const handleOwnerAgentTrigger = async (sock, m, isOwner, usedPrefix) => {
    if (!isOwner || !m.body) return false;

    // Jangan teruskan ke AI jika pesan merupakan command berprefix (misal: .hapus, .menu)
    const prefixes = [settings.prefix, ...(settings.prefixAliases || [])].filter(Boolean);
    if (usedPrefix || prefixes.some((p) => m.body.trim().startsWith(p))) return false;

    const normalizedBody = m.body.trim().toLowerCase();
    if (['confirm', 'cancel'].includes(normalizedBody)) {
        const { hasPendingConfirmation, resolvePendingConfirmation } =
            await import('../services/ownerAgent.js');
        if (hasPendingConfirmation(m.chat)) {
            await m.react('⏳');
            const result = await resolvePendingConfirmation(m, normalizedBody === 'confirm');
            await m.reply(result);
            await m.react('✅');
            return true;
        }
    }

    if (!isAddressedToBot(sock, m).addressed) return false;

    // Bersihkan mention bot dari text prompt agar prompt bersih
    m.body = stripBotMentions(sock, m.body);

    logger.agent({
        phase: 'PROMPT',
        room: m.isGroup ? m.metadata?.subject || m.chat : 'Private',
        sender: m.pushName || m.sender?.split('@')[0] || 'Owner',
        action: m.body,
    });

    await m.react('🤔');
    try {
        const { generateAIResponse } = await import('../lib/ai.js');
        const response = await generateAIResponse({
            sock,
            m,
            prompt: m.body,
            chatId: m.chat,
            isOwner: true,
        });
        await m.reply(response);
        await m.react('✅');
    } catch (error) {
        logger.agent({
            phase: 'FAIL',
            room: m.isGroup ? m.metadata?.subject || m.chat : 'Private',
            sender: m.pushName || m.sender?.split('@')[0] || 'Owner',
            action: m.body,
            result: error.message,
        });
        logger.error(error, 'Owner Agent Error');
        await m.react('❌');
        await m.reply(`❌ Owner Agent error: ${error.message}`);
    }
    return true;
};
