import {
    CHAT_THEME_PRESETS,
    groupPermissions,
    isWallpaperMessage,
    parseTheme,
    readImage,
    setThemeGroup,
    ThemeError,
} from '../../lib/group-theme.js';

const HELP = `*Tema grup*

.tema pink — wallpaper warna solid
.tema #121212 bubble pink-tonal
.tema preset pink — preset WhatsApp
.tema bubble royal-blue
.tema gambar — reply foto/GIF/video
.tema gambar bubble royal-blue
.tema https://example.com/wallpaper.jpg
.tema reset
.tema list

Foto juga bisa dikirim dengan caption .tema. Maksimal 10 MB; GIF/video memakai frame pertama.
Perubahan hanya untuk admin grup atau owner bot. Bot harus admin jika perubahan info grup dibatasi.
Mendukung transport Zapo dan Baileys.`;

export default {
    name: 'tema',
    aliases: ['settema', 'theme', 'wallpaper'],
    description: 'Atur tema, bubble, dan wallpaper grup',
    category: 'Group',
    guards: ['group'],
    execute: async (sock, m, args, text) => {
        if (!m.isGroup) return m.reply('Perintah ini hanya bisa digunakan di dalam grup.');
        try {
            const media = isWallpaperMessage(m.quoted) ? m.quoted : m;
            const parsed = parseTheme(text, isWallpaperMessage(media));
            if (parsed.mode === 'help') return m.reply(HELP);
            if (parsed.mode === 'list') {
                return m.reply(
                    '*Preset tema dan bubble*\n\n' +
                        Object.keys(CHAT_THEME_PRESETS).join('\n') +
                        '\n\nContoh: .tema preset pink atau .tema bubble royal-blue'
                );
            }
            // Fetch fresh permissions; cached metadata on the incoming message can be stale.
            const metadata = await sock.groupMetadata(m.chat);
            if (!metadata || !Array.isArray(metadata.participants) || metadata.id !== m.chat) {
                throw new ThemeError('GROUP', 'Metadata grup tidak tersedia. Coba lagi nanti.');
            }
            const permission = groupPermissions(sock, m, metadata, m.isOwner === true);
            if (!permission.allowed)
                return m.reply('Hanya admin grup atau owner bot yang boleh mengubah tema.');
            if (permission.restricted && !permission.botAdmin) {
                return m.reply(
                    'Bot harus admin untuk mengubah tema grup yang membatasi perubahan info.'
                );
            }
            const content = {};
            if (parsed.mode === 'reset') content.reset = true;
            if (parsed.mode === 'color') content.color = parsed.hex;
            if (parsed.mode === 'preset') content.theme = parsed.scheme;
            if (parsed.bubble) content.bubble = parsed.bubble;
            if (parsed.mode === 'wallpaper')
                content.wallpaper = parsed.url || (await readImage(media));
            await setThemeGroup(sock, m.chat, content, { metadata });
            return m.reply(
                `WhatsApp menerima perubahan: ${parsed.label}. Periksa tampilannya di grup.`
            );
        } catch (error) {
            if (error.acceptedMessageIds?.length) {
                return m.reply(
                    'Tema pertama sudah diterima, tetapi perubahan berikutnya belum selesai. Periksa grup sebelum mencoba lagi.\n' +
                        (error instanceof ThemeError
                            ? error.message
                            : 'Terjadi kesalahan saat memproses tema.')
                );
            }
            if (error instanceof ThemeError) return m.reply(error.message);
            throw error;
        }
    },
};
