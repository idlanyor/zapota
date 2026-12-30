import logger from '../../utils/logger.js';
import { coreRequest } from '../../services/kanataCore.js';
import { ensureWebAccount, WEB_URL } from '../../services/webAccount.js';
import { resolveSenderInfo } from '../../utils/phoneLookup.js';

export default {
    name: 'integrate',
    aliases: ['webauth', 'weblogin'],
    description: 'Generate atau atur password untuk login ke Dashboard Web',
    category: 'Finance',
    guards: ['private'],
    execute: async (sock, m, args) => {
        try {
            const password = args[0];

            if (!password) {
                const { phoneNumber } = await resolveSenderInfo(m);
                return m.reply(
                    `*INTEGRASI DASHBOARD WEB*\n\nGunakan perintah ini untuk mengatur password login ke dashboard web finansial kamu.\n\n*Cara Pakai:*\n.integrate <password_pilihan_kamu>\n\n*Detail Login Web:*\nUsername: \`${phoneNumber}\`\nPassword: (Sesuai yang kamu atur)\n\nTanpa password: ketik *.login*\n\n_Catatan: Jangan berikan password ini kepada siapapun._`
                );
            }

            if (password.length < 12) {
                return m.reply('Password minimal harus 12 karakter.');
            }

            const { user, phoneNumber } = await ensureWebAccount(m);
            const res = await coreRequest('POST', `/v1/users/${user.id}/password`, { password });
            if (!res.ok) throw new Error(res.error || 'Gagal set password');

            await m.reply(
                `*BERHASIL!*\n\nPassword dashboard web kamu telah diatur.\n\n*Link Web:* ${WEB_URL}\n*Username:* \`${phoneNumber}\`\n\nPassword tidak ditampilkan ulang demi keamanan.`
            );
        } catch (error) {
            logger.error(`Integrate Error: ${error.message}`);
            await m.reply('Terjadi kesalahan saat mengatur password integrasi.');
        }
    },
};
