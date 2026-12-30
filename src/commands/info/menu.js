import { getBotSettings } from '../../services/settingsService.js';
import { readFile } from 'node:fs/promises';
import sharp from 'sharp';
import { commands } from '../../lib/commands.js';
import { settings } from '../../config/settings.js';
import { botNameOf, getBotProfile, subBotBannerPath } from '../../lib/botProfile.js';
import { isAiPublic, subBotDenial } from '../../pipeline/guards.js';
import { sendLinkPreviewText } from '../../wa/linkPreview.js';

const MENU_BANNER = new URL('../../assets/kanata-menu-banner-paper-cut.png', import.meta.url);
const KANATA_SITE_URL = 'https://kanata.irengcloud.com';
let menuThumbnailPromise;

export const getMenuThumbnail = () => {
    menuThumbnailPromise ??= readFile(MENU_BANNER)
        .then((image) =>
            sharp(image)
                .flatten({ background: '#ffffff' })
                .resize(600, 400, { fit: 'inside', withoutEnlargement: true })
                .jpeg({ quality: 84, mozjpeg: true })
                .toBuffer()
        )
        .catch(() => null);
    return menuThumbnailPromise;
};

/** Banner and branding for this socket: a customised premium sub-bot carries no Kanata link. */
const menuLook = async (sock) => {
    const profile = getBotProfile(sock);
    const banner =
        profile.tier === 'premium' &&
        (await readFile(subBotBannerPath(profile.number)).catch(() => null));
    return {
        thumbnail: banner || (await getMenuThumbnail()),
        branded: !banner && botNameOf(sock) === settings.botName,
    };
};

/**
 * Menu as a link-preview text (the `.is` style, which regular WhatsApp shows).
 * Falls back to banner image + caption, then plain text.
 */
export const sendMenu = async (
    sock,
    m,
    { text, thumbnail, title, description, branded = true }
) => {
    if (thumbnail && branded) {
        try {
            return await sendLinkPreviewText(sock, m, {
                text: `${text}\n\n${KANATA_SITE_URL}`,
                url: KANATA_SITE_URL,
                title,
                description,
                image: thumbnail,
            });
        } catch (err) {
            console.error('Menu link preview failed, sending image instead:', err.message);
        }
    }
    return sock.sendMessage(m.chat, thumbnail ? { image: thumbnail, caption: text } : { text }, {
        quoted: m,
    });
};

// Category mapping for better organization
const categoryOrder = [
    'AI',
    'Downloader',
    'Sticker',
    'Tools',
    'Islamic',
    'Culture',
    'Group',
    'Finance',
    'Utility',
    'Panel',
    'Cloudflare',
    'Users',
    'General',
    'Info',
    'RPG',
    'Games',
    'Owner',
];

const sections = [
    ['Asisten & media', ['AI', 'Downloader', 'Sticker', 'Tools']],
    ['Komunitas', ['Group', 'RPG', 'Games', 'Islamic', 'Culture']],
    ['Layanan', ['Finance', 'Panel', 'Cloudflare']],
];
const groupedCategories = new Set(sections.flatMap(([, categories]) => categories));
const hiddenCommands = new Set(['menu', 'menutest', 'menubanner']);

export const getMenuGroups = (categories) =>
    [
        ...sections.map(([heading, keys]) => [
            heading,
            keys.filter((key) => categories.includes(key)),
        ]),
        ['Bot & akun', categories.filter((category) => !groupedCategories.has(category))],
    ].filter(([, keys]) => keys.length > 0);

const commandRow = (command) => `› \`${command}\``;

export const formatKanataMenu = (title, menu, groups, previewLabel) => {
    const header = [`*✦ ${title.toUpperCase()}*`];
    if (previewLabel) header.push(`_${previewLabel}_`);
    return [
        header.join('\n'),
        ...groups.map(([heading, categories]) =>
            [
                `*${heading}*`,
                ...categories.map((category) => commandRow(`${menu} ${category.toLowerCase()}`)),
            ].join('\n')
        ),
    ].join('\n\n');
};

/** Commands a sub-bot's users can never run stay out of its menu. */
const usableOn = (profile, cmd, botSettings) =>
    profile.kind !== 'sub' ||
    (!subBotDenial(profile, cmd) && (cmd.category !== 'AI' || isAiPublic(botSettings)));

export const getMenuDirectory = async (sock) => {
    const profile = getBotProfile(sock);
    const botSettings = await getBotSettings();
    const disabledList = botSettings?.disabledCommands ?? [];
    const categories = {};

    for (const cmd of new Set(commands.values())) {
        if (disabledList.includes(cmd.name) || hiddenCommands.has(cmd.name)) continue;
        if (!usableOn(profile, cmd, botSettings)) continue;
        const category = cmd.category || 'General';
        if (category === 'Blog') continue;
        (categories[category] ??= []).push(cmd);
    }

    const sortedCategories = Object.keys(categories).sort((a, b) => {
        const aIndex = categoryOrder.indexOf(a);
        const bIndex = categoryOrder.indexOf(b);
        return (aIndex === -1 ? 999 : aIndex) - (bIndex === -1 ? 999 : bIndex);
    });
    return { categories, sortedCategories };
};

export default {
    name: 'menu',
    aliases: ['help', 'cmd'],
    description: 'Show available commands in text format',
    category: 'Info',
    execute: async (sock, m, args) => {
        const { categories, sortedCategories } = await getMenuDirectory(sock);
        let inputCategory = args[0]?.toLowerCase();
        if (inputCategory === 'game') inputCategory = 'games';

        const botName = botNameOf(sock).replaceAll('_', ' ');
        const menu = `${settings.prefix}menu`;

        if (!inputCategory) {
            return sendMenu(sock, m, {
                text: formatKanataMenu(botName, menu, getMenuGroups(sortedCategories)),
                ...(await menuLook(sock)),
                title: botName,
                description: `${sortedCategories.length} kategori`,
            });
        }

        const selectedCat = sortedCategories.find((c) => c.toLowerCase() === inputCategory);
        if (!selectedCat) {
            return m.reply(
                `Kategori *${args[0]}* tidak ditemukan.\nKetik \`${menu}\` untuk melihat daftar kategori.`
            );
        }

        categories[selectedCat].sort((a, b) => a.name.localeCompare(b.name));
        const commandRows = categories[selectedCat].map((cmd) =>
            commandRow(`${settings.prefix}${cmd.name}`)
        );
        const title = `✦ ${selectedCat.toUpperCase()}`;
        const menuText = [`*${title}*`, '', ...commandRows, '', `Kembali ke \`${menu}\``].join(
            '\n'
        );
        await sendMenu(sock, m, {
            text: menuText,
            ...(await menuLook(sock)),
            title,
            description: `${botName} · ${categories[selectedCat].length} perintah`,
        });
    },
};
