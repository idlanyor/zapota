# Membuat dan memperbaiki plugin

Contoh minimal (`src/commands/tools/halo.js`):

```js
export default {
    name: 'halo',
    aliases: ['hai'],
    description: 'Sapa pengguna',
    category: 'Tools',
    // guards: ['group', 'admin'],  // pilihan: owner, group, private, admin, botAdmin
    execute: async (sock, m, args, text) => {
        await m.reply(`Halo ${text || m.pushName}`);
    },
};
```

- Helper: `m.reply(teks)`, `m.react(emoji)`, `m.download()`, `m.quoted?.download()`.
- Data pesan: `m.sender`, `m.chat`, `m.isGroup`, `m.isOwner`, `m.quoted`.
- Prefix: `import { settings } from '../../config/settings.js'` lalu `settings.prefix`.
- Kategori `Owner` otomatis khusus owner. Kategori `AI` khusus owner kecuali AI publik aktif.
- Sebelum memakai import, pastikan export-nya ada: `grep -n "^export" <file>`.
- Cek nama dan alias belum dipakai (`plugin_list`, grep di `src/commands`).
- `plugin_write` menimpa file bernama sama di kategori mana pun. Baca dulu dengan `plugin_read`.
- Tulis kode lengkap, bukan potongan. Setelah tersimpan, tes dengan `run_bot_command`.
- Perubahan di luar `src/commands/` baru aktif setelah Owner restart bot.
- YouTube: pakai `src/lib/ytdlp.js`, bukan API/scraper pihak ketiga.
