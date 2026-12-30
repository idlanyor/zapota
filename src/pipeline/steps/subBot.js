/**
 * Sub-bot (jadibot) gate: decides which messages a user's sub-bot answers.
 * Messages on the main bot's socket pass straight through.
 *
 *   free     → only its owner (messages typed on the linked phone), only in
 *              private chats
 *   premium  → everyone, private chats and groups
 *   any tier → never its own outgoing replies; silent in its private chat
 *              with the main bot and in groups the main bot is in
 */
import { getBotProfile, mainSocket, matchKeyword, sentBySubBot } from '../../lib/botProfile.js';
import { findParticipant } from '../../lib/groupRoles.js';
import { jidNormalizedUser } from '../../wa/helpers.js';
import { getCachedGroupMetadata, refreshGroupMetadata } from '../../middlewares/group.js';

/** Last known main-bot identity, so the check still works while it reconnects. */
let lastMainUser = null;

const mainBotUser = () => {
    const user = mainSocket()?.user;
    if (user?.id) lastMainUser = { id: user.id, lid: user.lid };
    return lastMainUser;
};

const groupParticipants = async (sock, jid) => {
    const cached = getCachedGroupMetadata(jid)?.data;
    if (cached?.participants?.length) return cached.participants;
    try {
        return (await refreshGroupMetadata(sock, jid))?.participants || [];
    } catch {
        return [];
    }
};

/** True when the main bot is a member of group `jid`. */
export const mainBotInGroup = async (sock, jid) => {
    const main = mainBotUser();
    if (!main) return false;
    return Boolean(findParticipant(await groupParticipants(sock, jid), main.id, main.lid));
};

/**
 * True for a private chat with the main bot. The sub-bot's owner talks to the
 * main bot from the same phone, so those messages also reach the sub-bot.
 */
export const isChatWithMainBot = (m) => {
    const main = mainBotUser();
    if (!main || m.isGroup) return false;
    const mainJids = new Set([main.id, main.lid].filter(Boolean).map(jidNormalizedUser));
    return [m.chat, m.chatAlt].some((jid) => jid && mainJids.has(jidNormalizedUser(jid)));
};

export const subBotGate = async (ctx, next) => {
    const profile = getBotProfile(ctx.sock);
    if (profile.kind !== 'sub') return next();

    const { sock, m } = ctx;
    if (m.key.fromMe && sentBySubBot(sock, m.key.id)) return;
    if (isChatWithMainBot(m)) return;

    if (profile.tier !== 'premium') {
        if (m.isGroup || !m.key.fromMe) return;
    } else if (m.isGroup && (await mainBotInGroup(sock, m.chat))) {
        return;
    }

    ctx.subBot = profile;
    profile.onActivity?.();
    await next();
};

/** Same keyword, same chat: quiet for this long, so two bots cannot answer each other forever. */
const REPLY_COOLDOWN_MS = 10_000;

/** Premium sub-bots answer other people's messages that contain a saved keyword. */
export const subBotAutoReply = async (ctx, next) => {
    const { subBot, m, usedPrefix, groupData } = ctx;
    if (subBot?.tier !== 'premium' || usedPrefix || m.key.fromMe || groupData?.mute) return next();

    const keyword = matchKeyword(subBot.replies.keys(), m.body, { exact: m.isGroup });
    if (!keyword) return next();

    const key = `${m.chat}|${keyword}`;
    const now = Date.now();
    if (now - (subBot.repliedAt.get(key) ?? 0) < REPLY_COOLDOWN_MS) return;
    if (subBot.repliedAt.size > 1000) subBot.repliedAt.clear();
    subBot.repliedAt.set(key, now);
    await m.reply(subBot.replies.get(keyword));
};
