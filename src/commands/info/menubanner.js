import { readFile } from 'node:fs/promises';

const banners = [
    { title: 'Mint Studio', file: 'kanata-menu-banner-mint-studio.png' },
    { title: 'Midnight', file: 'kanata-menu-banner-midnight.png' },
    { title: 'Paper Cut', file: 'kanata-menu-banner-paper-cut.png' },
];

export default {
    name: 'menubanner',
    description: 'Lihat tiga rancangan banner menu Kanata',
    category: 'Info',
    guards: ['owner'],
    execute: async (sock, m) => {
        const images = await Promise.all(
            banners.map(({ file }) => readFile(new URL(`../../assets/${file}`, import.meta.url)))
        );

        for (const [index, { title }] of banners.entries()) {
            await sock.sendMessage(m.chat, {
                image: images[index],
                mimetype: 'image/png',
                caption: `*${index + 1} · ${title}*`,
            });
        }
    },
};
