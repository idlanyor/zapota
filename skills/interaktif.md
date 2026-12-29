# Tombol, list, carousel, preview (transport zapo)

Contoh yang benar: `src/commands/owner/testbutton.js` (tombol), `src/commands/info/is.js` (link preview).

- Tombol di zapo: `sock.sendMessage(chat, { interactiveMessage: { body, footer, header, nativeFlowMessage: { messageVersion: 1, buttons } } }, { quoted: m })`.
- Jangan tambahkan node `<biz>` untuk list/native flow (zapo sudah menambahkan). Dobel = pesan tidak tampil.
- Carousel justru perlu `<biz>` native_flow mixed v9 dari pemanggil.
- Jangan kirim `<bot biz_bot="1">`: tidak tampil di chat pribadi.
- Jangan pakai `externalAdReply` untuk konten penting: WhatsApp biasa membuangnya diam-diam. Pakai gambar + caption.
- Kegagalan ini tidak menimbulkan error. Minta Owner mengecek di HP sebelum menyatakan berhasil.
