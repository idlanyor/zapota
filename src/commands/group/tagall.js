import { isParticipantAdmin } from '../../lib/groupRoles.js';

export default {
    name: 'tagall',
    aliases: ['everyone'],
    description: 'Mention semua anggota dengan daftar terlihat (khusus admin)',
    category: 'Group',
    guards: ['group'],
    execute: async (sock, m, args, text) => {
        const participants = (await sock.groupMetadata(m.chat)).participants || [];
        if (!m.isOwner && !isParticipantAdmin(participants, m.sender)) {
            return m.reply('Perintah ini khusus admin grup.');
        }
        const list = participants.map((p) => `• @${p.id.split('@')[0]}`).join('\n');
        await sock.sendMessage(
            m.chat,
            { text: `*📢 ${text || 'Tag semua anggota'}*\n\n${list}`, mentions: participants.map((p) => p.id) },
            { quoted: m }
        );
    },
};
