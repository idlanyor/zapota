export default [
    {
        name: 'linkgroup',
        aliases: ['linkgc', 'linkgrup'],
        description: 'Ambil link undangan grup',
        category: 'Group',
        guards: ['group', 'admin', 'botAdmin'],
        execute: async (sock, m) => {
            const code = await sock.groupInviteCode(m.chat);
            await m.reply(`https://chat.whatsapp.com/${code}`);
        },
    },
    {
        name: 'revoke',
        aliases: ['resetlink'],
        description: 'Reset link undangan grup',
        category: 'Group',
        guards: ['group', 'admin', 'botAdmin'],
        execute: async (sock, m) => {
            const code = await sock.groupRevokeInvite(m.chat);
            await m.reply(`Link lama dicabut. Link baru:\nhttps://chat.whatsapp.com/${code}`);
        },
    },
    {
        name: 'jointo',
        aliases: ['joingc'],
        description: 'Bot bergabung ke grup lewat link (owner)',
        category: 'Owner',
        guards: ['owner'],
        execute: async (sock, m, args, text) => {
            const code = text.match(/chat\.whatsapp\.com\/(?:invite\/)?([0-9A-Za-z]{20,26})/i)?.[1];
            if (!code) return m.reply('Kirim link grup yang valid.\nContoh: .jointo https://chat.whatsapp.com/xxxx');
            try {
                await sock.groupAcceptInvite(code);
                await m.reply('Berhasil bergabung ke grup.');
            } catch (err) {
                await m.reply(`Gagal bergabung: ${err.message}`);
            }
        },
    },
];
