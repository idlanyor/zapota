import { downloadMediaBuffer } from '../../wa/helpers.js';
import { settings } from '../../config/settings.js';
import { generateAIResponse, generateWebsite } from '../../lib/ai.js';
import { sendAiRichReply, withTyping } from '../../wa/aiRich.js';

const WEBSITE_COMMAND = /^website(?:\s+([\s\S]*))?$/i;
const WEBSITE_REQUEST =
    /^(?:(?:tolong|coba|boleh|bisa)\s+)*(?:buat(?:kan|in)?|bikin(?:kan|in)?|generate|publish(?:kan)?|hosting(?:kan)?|deploy)\s+(?:(?:sebuah|satu)\s+)?(?:website|web|situs|halaman html|landing page)\b/i;

export default {
    name: 'ai',
    aliases: ['gemini', 'gmn', 'ask', 'claude', 'kanata'],
    description: 'AI Assistant (Claude-compatible) dengan tool command dan shell khusus Owner',
    category: 'AI',
    execute: async (sock, m, args, text) => {
        try {
            const input = text?.trim() || '';
            const websiteCommand = WEBSITE_COMMAND.exec(input);
            const directRequest = m.isOwner ? WEBSITE_REQUEST.exec(input) : null;
            if (websiteCommand || directRequest) {
                if (!m.isOwner) return m.reply('Pembuatan website hanya tersedia untuk owner.');
                const prompt = websiteCommand ? websiteCommand[1] : input;
                if (!prompt) {
                    return m.reply(
                        `Contoh: ${settings.prefix}ai website Buat landing page untuk kedai kopi, slug kopi-senja`
                    );
                }

                await m.react('⏳').catch(() => {});
                const preserveReference =
                    directRequest &&
                    /^(?:nya)?[.!]?$/i.test(input.slice(directRequest[0].length).trim());
                await m.reply('Sedang mendesain website, biasanya sekitar 1 menit.').catch(() => {});
                const url = await withTyping(sock, m.chat, () =>
                    generateWebsite({
                        m,
                        prompt,
                        reference: m.quoted?.text,
                        preserveReference,
                        onFallback: () =>
                            m.reply('Desain AI gagal, aku pakai template sederhana.').catch(() => {}),
                        onRetry: () =>
                            m.reply('Koneksi ke AI sempat putus. Aku coba lagi.').catch(() => {}),
                    })
                );
                await m.reply(`*Website sudah dipublikasikan*\n${url}`);
                await m.react('✅').catch(() => {});
                return;
            }

            const isQuoted = !!m.quoted;
            const msg = isQuoted ? m.quoted : m.msg;
            const mime = msg.mimetype || '';
            const mtype = isQuoted ? m.quoted.mtype : m.mtype;

            const isImage = /image/.test(mime) || /imageMessage/.test(mtype);
            const isVideo = /video/.test(mime) || /videoMessage/.test(mtype);
            const isAudio = /audio/.test(mime) || /audioMessage/.test(mtype);

            let prompt = text;
            let imageBuffer = null;
            let imageMime = null;

            if (isVideo || isAudio) {
                return m.reply(
                    'Backend Claude-compatible saat ini hanya mendukung teks dan gambar.'
                );
            }

            if (isImage) {
                await m.react('⏳');

                const buffer = await downloadMediaBuffer(msg, 'image', sock);

                imageBuffer = buffer;
                imageMime = mime || 'image/jpeg';
                if (!prompt) prompt = 'Analisis gambar ini secara detail.';
            } else if (isQuoted && m.quoted.text) {
                prompt = prompt
                    ? `Context: "${m.quoted.text}"

Question: ${prompt}`
                    : m.quoted.text;
            }

            if (!prompt && !imageBuffer) {
                return m.reply(
                    `${settings.prefix}ai <pertanyaan> (bisa reply gambar)${m.isOwner ? `\n${settings.prefix}ai website <brief>` : ''}`
                );
            }

            if (!imageBuffer) await m.react('⏳');

            const response = await withTyping(sock, m.chat, () =>
                generateAIResponse({
                    sock,
                    m,
                    prompt,
                    imageBuffer,
                    imageMime,
                    chatId: m.chat,
                    isOwner: Boolean(m.isOwner),
                    richOutput: true,
                })
            );

            await sendAiRichReply(sock, m, response);
            await m.react('✅');
        } catch (error) {
            console.error('AI API Error:', error);
            await m.react('❌');
            await m.reply(`Error: ${error.message || 'Failed to process request'}`);
        }
    },
};
