import axios from 'axios';
import { Sticker, StickerTypes } from '../../lib/stickerFormatter.js';

// Google Emoji Kitchen files live under a release date; newer pairs exist only in newer releases.
const DATES = [
    '20250130', '20241001', '20240610', '20240206', '20231128', '20230803', '20230418', '20230301',
    '20221101', '20220815', '20220406', '20220203', '20211115', '20210521', '20210218', '20201001',
];

const codepoints = (emoji) => [...emoji].map((c) => c.codePointAt(0).toString(16));
// Kitchen file names drop the variation selector (fe0f) in the folder but keep it in some pairs.
const keys = (emoji) => {
    const cps = codepoints(emoji);
    const plain = cps.filter((c) => c !== 'fe0f').join('-u');
    return [...new Set([plain, cps.join('-u')])];
};

const exists = (url) =>
    axios.head(url, { timeout: 8000, validateStatus: (s) => s === 200 }).then(
        () => url,
        () => null
    );

const findMix = async (a, b) => {
    const urls = [];
    for (const date of DATES) {
        for (const [x, y] of [[a, b], [b, a]]) {
            for (const kx of keys(x)) {
                for (const ky of keys(y)) {
                    urls.push(
                        `https://www.gstatic.com/android/keyboard/emojikitchen/${date}/u${kx}/u${kx}_u${ky}.png`
                    );
                }
            }
        }
    }
    const hits = await Promise.all(urls.map(exists));
    return hits.find(Boolean); // newest date first
};

export default {
    name: 'emojimix',
    aliases: ['mix', 'emix'],
    description: 'Gabungkan 2 emoji jadi stiker (.emojimix 😀+😍)',
    category: 'Sticker',
    execute: async (sock, m, args, text) => {
        const emojis = [...(text || '').matchAll(/\p{Extended_Pictographic}(?:️|‍\p{Extended_Pictographic})*/gu)].map((x) => x[0]);
        if (emojis.length !== 2) return m.reply('Kirim 2 emoji.\nContoh: .emojimix 😀+😍');

        await m.react('⏳');
        try {
            const url = await findMix(emojis[0], emojis[1]);
            if (!url) {
                await m.react('❌');
                return m.reply('Kombinasi emoji itu tidak tersedia, coba yang lain.');
            }
            const { data } = await axios.get(url, { responseType: 'arraybuffer', timeout: 15000 });
            const sticker = new Sticker(data, {
                pack: 'Kanata',
                author: 'Emoji Mix',
                type: StickerTypes.FULL,
                quality: 80,
            });
            await sock.sendMessage(m.chat, { sticker: await sticker.toBuffer() }, { quoted: m });
            await m.react('✅');
        } catch (err) {
            await m.react('❌');
            await m.reply(`Gagal membuat emojimix: ${err.message}`);
        }
    },
};
