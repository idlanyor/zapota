import { rejectWgRequest } from '../../services/sakura.js';

export default {
    name: 'rejectwg',
    aliases: ['denywg', 'wgreject'],
    description: 'Tolak Pendaftaran WireGuard Sakura (Khusus Owner)',
    category: 'Owner',
    execute: async (sock, m, args) => {
        const reqId = args[0];
        if (!reqId) {
            return m.reply('❌ Harap sertakan ID permintaan WireGuard.');
        }

        try {
            let data;
            try {
                data = await rejectWgRequest(reqId);
            } catch (err) {
                return m.reply(`❌ Gagal menolak permintaan: ${err.message}`);
            }

            const { name, whatsapp } = data;
            const targetJid = `${whatsapp.replace(/\D/g, '')}@s.whatsapp.net`;

            await sock.sendMessage(targetJid, {
                text: `❌ *Permintaan WireGuard Ditolak*\n\nMohon maaf, permintaan pendaftaran WireGuard Sakura Anda (${reqId}) ditolak oleh Owner.`
            });

            return m.reply(`❌ *Permintaan WireGuard Ditolak!*\n\nID: *${reqId}*\nNama: *${name}*\nNo WA: *${whatsapp}*`);

        } catch (err) {
            console.error('Error in rejectwg command:', err);
            return m.reply(`❌ Gagal memproses penolakan: ${err.message}`);
        }
    }
};
