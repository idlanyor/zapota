import { jest } from '@jest/globals';
import menu from '../src/commands/info/menu.js';
import menutest from '../src/commands/info/menutest.js';
import { getMenuDirectory } from '../src/commands/info/menu.js';
import { registerSubBot } from '../src/lib/botProfile.js';
import { commands } from '../src/lib/commands.js';
import { settingsRepo } from '../src/database/repos/settingsRepo.js';

const addCommand = (command) => {
    commands.set(command.name, command);
    for (const alias of command.aliases || []) commands.set(alias, command);
};

const message = {
    sender: '628123@s.whatsapp.net',
    chat: 'room@g.us',
    key: { id: 'MENU1' },
    message: { conversation: '.menu' },
    reply: jest.fn(),
};

/** zapo-like socket whose thumbnail upload succeeds. */
const zapoSock = () => ({
    sendMessage: jest.fn().mockResolvedValue({ key: { id: 'img-id' } }),
    relayMessage: jest.fn().mockResolvedValue({ key: { id: 'relay-id' } }),
    __zapo: {
        message: {
            upload: jest.fn().mockResolvedValue({
                url: 'https://cdn.test/t',
                directPath: '/t',
                mediaKey: Buffer.from('key'),
                fileSha256: Buffer.from('sha'),
                fileEncSha256: Buffer.from('enc'),
                fileLength: 1,
                mediaKeyTimestamp: 1,
            }),
        },
    },
});

/** Socket whose thumbnail upload fails, forcing the image fallback. */
const failingSock = () => ({
    ...zapoSock(),
    __zapo: { message: { upload: jest.fn().mockRejectedValue(new Error('upload down')) } },
});

describe('menu command', () => {
    beforeEach(() => {
        commands.clear();
        addCommand({ name: 'menu', aliases: ['help'], category: 'Info', execute: jest.fn() });
        addCommand({
            name: 'profil',
            aliases: ['ktp', 'status'],
            category: 'RPG',
            execute: jest.fn(),
        });
        jest.spyOn(settingsRepo, 'get').mockResolvedValue({ disabledCommands: [] });
        jest.spyOn(console, 'error').mockImplementation(() => {});
        message.reply.mockClear();
    });

    test('a sub-bot lists only what its users can run', async () => {
        addCommand({ name: 'jadibot', category: 'Jadibot', execute: jest.fn() });
        addCommand({ name: 'store', category: 'General', execute: jest.fn() });
        addCommand({ name: 'kick', category: 'Group', execute: jest.fn() });
        const names = async (sock) =>
            Object.values((await getMenuDirectory(sock)).categories)
                .flat()
                .map((c) => c.name ?? c)
                .sort();
        const free = {};
        const premium = {};
        registerSubBot(free, { number: '1', tier: 'free' });
        registerSubBot(premium, { number: '2', tier: 'premium' });
        expect(await names(free)).toEqual(['profil']);
        expect(await names(premium)).toEqual(['kick', 'profil']);
        expect(await names({})).toEqual(['jadibot', 'kick', 'profil', 'store']);
    });

    afterEach(() => {
        jest.restoreAllMocks();
        commands.clear();
    });

    test('sends the main menu as a link-preview text like .is', async () => {
        const sock = zapoSock();

        await menu.execute(sock, message, []);

        expect(sock.sendMessage).not.toHaveBeenCalled();
        expect(sock.__zapo.message.upload).toHaveBeenCalledWith(expect.any(Buffer), {
            type: 'thumbnail-link',
            mimetype: 'image/jpeg',
        });
        const [chat, content] = sock.relayMessage.mock.calls[0];
        expect(chat).toBe(message.chat);
        const ext = content.extendedTextMessage;
        expect(ext.text).toContain('*✦ ');
        expect(ext.text).toContain('*Komunitas*\n› `.menu rpg`');
        expect(ext.text).toContain('https://kanata.irengcloud.com');
        expect(ext.matchedText).toBe('https://kanata.irengcloud.com');
        expect(ext.thumbnailDirectPath).toBe('/t');
        expect(ext.contextInfo).toMatchObject({
            isForwarded: true,
            stanzaId: 'MENU1',
            participant: message.sender,
        });
        expect(ext.contextInfo.externalAdReply).toBeUndefined();
    });

    test('falls back to banner image + caption when the preview upload fails', async () => {
        const sock = failingSock();

        await menu.execute(sock, message, []);

        expect(sock.relayMessage).not.toHaveBeenCalled();
        const content = sock.sendMessage.mock.calls[0][1];
        expect(content.image).toEqual(expect.any(Buffer));
        expect(content.caption).toContain('`.menu rpg`');
    });

    test('shows only primary command names in category details', async () => {
        const sock = zapoSock();

        await menu.execute(sock, message, ['rpg']);

        const ext = sock.relayMessage.mock.calls[0][1].extendedTextMessage;
        expect(ext.title).toBe('✦ RPG');
        expect(ext.text).toContain('› `.profil`');
        expect(ext.text).toContain('Kembali ke `.menu`');
        expect(ext.text).not.toContain('ktp');
        expect(ext.text).not.toContain('status');
        expect(ext.contextInfo.mentionedJid).toBeUndefined();
    });

    test('sends the three previews in order with the same available categories', async () => {
        addCommand({ name: 'play', category: 'Downloader', execute: jest.fn() });
        addCommand({ name: 'listposts', category: 'Blog', execute: jest.fn() });
        addCommand({ name: 'internal', category: 'Owner', execute: jest.fn() });
        addCommand({ ...menutest, category: 'Preview' });
        settingsRepo.get.mockResolvedValue({ disabledCommands: ['internal'] });
        const sock = zapoSock();

        await menutest.execute(sock, message);

        const previews = sock.relayMessage.mock.calls.map(
            ([, { extendedTextMessage }]) => extendedTextMessage
        );
        expect(previews).toHaveLength(3);
        expect(previews[0].text).toContain('_1 · Minimal_');
        expect(previews[1].text).toContain('_2 · Direktori ringkas_');
        expect(previews[2].text).toContain('_3 · Khas Kanata_');
        for (const { text, description } of previews) {
            expect(text).toContain('downloader');
            expect(text).toContain('rpg');
            expect(text).not.toContain('preview');
            expect(text).not.toContain('owner');
            expect(text).not.toContain('blog');
            expect(description).toBe('2 kategori');
        }
        const mainSock = zapoSock();
        await menu.execute(mainSock, message, []);
        const main = mainSock.relayMessage.mock.calls[0][1].extendedTextMessage;
        expect(main.text).toBe(previews[2].text.replace('\n_3 · Khas Kanata_', ''));
        await menu.execute(mainSock, message, ['blog']);
        expect(message.reply).toHaveBeenCalledWith(expect.stringContaining('tidak ditemukan'));
        expect(mainSock.relayMessage).toHaveBeenCalledTimes(1);
    });
});
