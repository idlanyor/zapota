import { settings } from '../../config/settings.js';
import {
    formatKanataMenu,
    getMenuDirectory,
    getMenuGroups,
    getMenuThumbnail,
    sendMenu,
} from './menu.js';

const displayNames = { Sticker: 'Stiker', Group: 'Grup', Games: 'Game' };
const inlineCode = (value) => `\`${value}\``;

export default {
    name: 'menutest',
    description: 'Bandingkan tiga gaya menu WhatsApp',
    category: 'Info',
    guards: ['owner'],
    execute: async (sock, m) => {
        const [{ sortedCategories }, thumbnail] = await Promise.all([
            getMenuDirectory(),
            getMenuThumbnail(),
        ]);
        const title = settings.botName.replaceAll('_', ' ');
        const menu = `${settings.prefix}menu`;
        const categoryKey = (category) => inlineCode(category.toLowerCase());
        const menuCommand = (category) => inlineCode(`${menu} ${category.toLowerCase()}`);
        const groups = getMenuGroups(sortedCategories);

        const minimal = sortedCategories.map(
            (category) => `*${displayNames[category] ?? category}* · ${menuCommand(category)}`
        );
        const directory = groups.map(
            ([heading, categories]) => `*${heading}*\n${categories.map(categoryKey).join(' · ')}`
        );

        const previews = [
            [`*${title}*`, '_1 · Minimal_', '', ...minimal].join('\n'),
            [
                `*${title}*`,
                '_2 · Direktori ringkas_',
                `Ketik ${inlineCode(`${menu} <kategori>`)}`,
                '',
                directory.join('\n\n'),
            ].join('\n'),
            formatKanataMenu(title, menu, groups, '3 · Khas Kanata'),
        ];

        for (const text of previews) {
            await sendMenu(sock, m, {
                text,
                thumbnail,
                title,
                description: `${sortedCategories.length} kategori`,
            });
        }
    },
};
