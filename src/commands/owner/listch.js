const ROLE_LABEL = { OWNER: '👑 Owner', ADMIN: '🛡️ Admin', SUBSCRIBER: '👤 Follower', GUEST: 'Guest' };

export default {
    name: 'listch',
    aliases: ['mych', 'channels', 'listsaluran'],
    description: 'Daftar channel yang diikuti bot (tandai yang bot jadi owner/admin)',
    category: 'Owner',
    execute: async (sock, m, args) => {
        const zapo = sock.__zapo;
        if (!zapo) return m.reply('Perintah ini hanya didukung di transport zapo.');

        try {
            const list = await zapo.newsletter.listSubscribed();
            const showAll = /^(all|semua)$/i.test(args[0] || '');
            const role = (c) => String(c.viewerRole || '').toUpperCase();
            const managed = list.filter((c) => ['OWNER', 'ADMIN'].includes(role(c)));
            const shown = showAll ? list : managed;

            if (!shown.length) {
                return m.reply(
                    showAll
                        ? 'Bot belum mengikuti channel apa pun.'
                        : `Bot nggak jadi owner/admin di channel mana pun (ikut ${list.length} channel). ` +
                              'Pakai *.listch all* buat lihat semuanya.'
                );
            }

            let text = `📢 *Channel ${showAll ? 'yang diikuti' : 'yang dikelola'} bot* (${shown.length})\n\n`;
            for (const c of shown) {
                text += `*${c.name || '(tanpa nama)'}*\n`;
                text += `➛ ${ROLE_LABEL[role(c)] || role(c) || '-'}\n`;
                text += `➛ JID: ${c.jid}\n`;
                if (c.subscribersCount != null) text += `➛ Follower: ${c.subscribersCount}\n`;
                if (c.invite) text += `➛ https://whatsapp.com/channel/${c.invite}\n`;
                text += '\n';
            }
            return m.reply(text.trim());
        } catch (err) {
            console.error('[listch] failed:', err);
            return m.reply(`Gagal ambil daftar channel: ${err.message}`);
        }
    },
};
