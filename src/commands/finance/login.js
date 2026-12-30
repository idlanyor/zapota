import { settings } from '../../config/settings.js';
import { createLoginLink, ensureWebAccount, LINK_TTL_MS } from '../../services/webAccount.js';

export default {
    name: 'login',
    aliases: ['masuk'],
    description: 'Tautan masuk ke dashboard web, tanpa password',
    category: 'Finance',
    guards: ['private'],
    execute: async (sock, m) => {
        const link = createLoginLink(await ensureWebAccount(m));
        await m.reply(
            `🔑 *MASUK KE DASHBOARD*\n\n${link}\n\n` +
                `Berlaku ${LINK_TTL_MS / 60_000} menit dan hanya bisa dipakai sekali.\n` +
                `Jangan teruskan ke siapa pun. Mau pakai password? Ketik *${settings.prefix}integrate*.`
        );
    },
};
