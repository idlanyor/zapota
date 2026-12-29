import { GROUP_JID, summarizeGroup } from '../../services/groupSummary.js';
import { sendAiRichReply, withTyping } from '../../wa/aiRich.js';

const DEFAULT_HOURS = 24;
const MAX_HOURS = 72;

export default {
    name: 'rangkum',
    aliases: ['summary', 'rekap'],
    description:
        'Rangkum obrolan grup atau tanya isinya (.rangkum [jam] [pertanyaan])',
    category: 'AI',
    execute: async (sock, m, args) => {
        if (m.chat !== GROUP_JID && !m.isOwner) {
            return m.reply('Perintah ini hanya untuk grup Antidonasi Hitam Legam.');
        }
        // A group only ever sees its own chat; a private chat gets the main group's.
        const target = m.isGroup ? m.chat : GROUP_JID;
        if (!sock.chatHistory) return m.reply('Riwayat chat hanya tersedia di transport zapo.');

        const hoursArg = /^(\d+)(?:j|jam)?$/i.exec(args[0] || '');
        const hours = hoursArg ? Number(hoursArg[1]) : DEFAULT_HOURS;
        if (hours < 1 || hours > MAX_HOURS) {
            return m.reply(`Rentang waktunya 1 sampai ${MAX_HOURS} jam.`);
        }
        const question = args.slice(hoursArg ? 1 : 0).join(' ');

        await m.react('⏳').catch(() => {});
        try {
            const summary = await withTyping(sock, m.chat, () =>
                summarizeGroup(sock, target, {
                    hours,
                    question,
                    isOwner: Boolean(m.isOwner),
                    skipId: m.id,
                })
            );
            if (summary) await sendAiRichReply(sock, m, summary);
            else await m.reply(`Tidak ada obrolan dalam ${hours} jam terakhir.`);
            await m.react('✅').catch(() => {});
        } catch (error) {
            console.error('Rangkum error:', error);
            await m.react('❌').catch(() => {});
            await m.reply(`Gagal merangkum: ${error.message}`);
        }
    },
};
