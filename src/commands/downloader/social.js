import { downloadYouTubeAudio, downloadYouTubeVideo } from '../../lib/ytdlp.js';

// yt-dlp does the work; the regex is the only gate, so input never becomes an option.
const SITES = [
    ['soundcloud', ['scdl'], 'SoundCloud', /^https?:\/\/(?:www\.|m\.|on\.)?soundcloud\.com\/\S+$/i, true],
    ['twitter', ['x', 'twdl'], 'Twitter/X', /^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/\w+\/status\/\d+\S*$/i],
    ['bluesky', ['bsky'], 'Bluesky', /^https?:\/\/(?:www\.)?bsky\.app\/profile\/[\w.:-]+\/post\/\w+\S*$/i],
];

export default SITES.map(([name, aliases, title, re, audio]) => ({
    name,
    aliases,
    description: `Download ${audio ? 'audio' : 'video'} ${title}`,
    category: 'Downloader',
    execute: async (sock, m, args, text) => {
        const url = (text || m.quoted?.text || '').trim().split(/\s+/)[0];
        if (!re.test(url)) return m.reply(`Kirim link ${title} yang valid.\nContoh: .${name} <link>`);

        await m.react('⏳');
        try {
            const opts = { urlCheck: (u) => re.test(u) };
            if (audio) {
                const { buffer, title: t } = await downloadYouTubeAudio(url, opts);
                await sock.sendMessage(
                    m.chat,
                    { audio: buffer, mimetype: 'audio/mpeg', fileName: `${t}.mp3` },
                    { quoted: m }
                );
            } else {
                const { buffer, title: t } = await downloadYouTubeVideo(url, { ...opts, height: 720 });
                await sock.sendMessage(
                    m.chat,
                    { video: buffer, caption: `*${title}*\n${t}`, mimetype: 'video/mp4' },
                    { quoted: m }
                );
            }
            await m.react('✅');
        } catch (err) {
            await m.react('❌');
            await m.reply(`Gagal download ${title}: ${err.message}`);
        }
    },
}));
