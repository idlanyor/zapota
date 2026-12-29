import { jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import { createDecipheriv, createHash, createHmac, hkdfSync } from 'node:crypto';
import protobuf from 'protobufjs';
import sharp from 'sharp';
import {
    buildChatThemePayload,
    CHAT_THEME_PRESETS,
    encryptWallpaper,
    groupPermissions,
    installChatThemeHelper,
    MAX_IMAGE_BYTES,
    normalizeWallpaper,
    parseTheme,
    readImage,
    setThemeGroup,
} from '../src/lib/group-theme.js';
import command from '../src/commands/group/theme.js';

// Independent schema: decoding via Baileys would silently drop the new theme field.
const Message = protobuf
    .parse(
        `syntax = "proto2";
message Message {
  optional Protocol protocolMessage = 12;
  optional Context messageContextInfo = 35;
}
message Protocol { optional int32 type = 2; optional Theme theme = 30; }
message Theme {
  optional int64 timestamp = 1;
  optional bool clear = 2;
  optional string scheme = 3;
  optional Default defaultWallpaper = 10;
  optional Solid solidColor = 11;
  optional Custom customImage = 13;
}
message Default { optional bool doodle = 1; }
message Solid { optional fixed32 light = 1; optional fixed32 dark = 2; optional bool doodle = 3; }
message Custom {
  optional string path = 1; optional bytes key = 2; optional bytes encHash = 3;
  optional bytes hash = 4; optional float dim = 5;
}
message Context { optional bytes secret = 3; }
`
    )
    .root.lookupType('Message');

const group = '123456@g.us';
const metadata = () => ({
    id: group,
    addressingMode: 'lid',
    restrict: false,
    participants: [
        { id: '100@lid', phoneNumber: '111@s.whatsapp.net', admin: 'admin' },
        { id: '200@lid', phoneNumber: '222@s.whatsapp.net', admin: 'admin' },
    ],
});

function socket({ ack = 'ok', mode = 'lid' } = {}) {
    const meta = metadata();
    meta.addressingMode = mode;
    const address = mode === 'pn' ? '222:1@s.whatsapp.net' : '200:1@lid';
    let memory = {};
    let inTransaction = false;
    const events = [];
    const sock = {
        authState: {
            creds: { me: { id: '111:1@s.whatsapp.net', lid: '100:1@lid' } },
            keys: {
                isInTransaction: () => inTransaction,
                get: jest.fn(async () => ({ [group]: memory })),
                set: jest.fn(async (data) => {
                    memory = data['sender-key-memory'][group];
                }),
                transaction: async (fn) => {
                    inTransaction = true;
                    try {
                        const result = await fn();
                        events.push('commit');
                        return result;
                    } finally {
                        inTransaction = false;
                    }
                },
            },
        },
        user: { id: '111:1@s.whatsapp.net', lid: '100:1@lid' },
        ws: Object.assign(new EventEmitter(), { isOpen: true }),
        ev: new EventEmitter(),
        groupMetadata: jest.fn(async () => meta),
        getUSyncDevices: jest.fn(async () => [{ jid: address, device: 1 }]),
        assertSessions: jest.fn(async () => {}),
        signalRepository: {
            hasSenderKey: jest.fn(async () => true),
            encryptGroupMessage: jest.fn(async ({ data }) => {
                // Decode the original protobuf before random padding, as a peer would.
                const unpadded = data.subarray(0, data.length - data.at(-1));
                sock.payloads.push(Message.decode(unpadded));
                return {
                    ciphertext: Buffer.from('encrypted'),
                    senderKeyDistributionMessage: Buffer.from('key'),
                };
            }),
        },
        createParticipantNodes: jest.fn(async (jids) => ({
            nodes: jids.map((jid) => ({ tag: 'to', attrs: { jid } })),
        })),
        sendNode: jest.fn(async (node) => {
            events.push('send');
            expect(inTransaction).toBe(false);
            if (ack === 'throw') throw new Error('network');
            if (ack === 'close') {
                sock.ev.emit('connection.update', { connection: 'close' });
                return;
            }
            if (ack === 'timeout') return;
            if (ack === 'second-rejected' && sock.payloads.length === 1) {
                // First update accepted; reject only the bubble override.
            } else if (ack === '403' || ack === 'second-rejected') {
                sock.ws.emit(`TAG:${node.attrs.id}`, {
                    tag: 'ack',
                    attrs: { class: 'message', id: node.attrs.id, from: group, error: '403' },
                });
                return;
            }
            sock.ws.emit(`TAG:${node.attrs.id}`, {
                tag: 'ack',
                attrs: { class: 'message', id: node.attrs.id, from: group },
            });
        }),
        payloads: [],
        events,
    };
    return sock;
}

const message = (overrides = {}) => ({
    isGroup: true,
    chat: group,
    sender: '222@s.whatsapp.net',
    key: { participant: '200@lid' },
    reply: jest.fn(async () => {}),
    ...overrides,
});

beforeEach(() => jest.spyOn(console, 'info').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

test('parses solid colors separately from presets and bubble-only replies', () => {
    expect(Object.keys(CHAT_THEME_PRESETS)).toHaveLength(49);
    expect(parseTheme('pink')).toMatchObject({ mode: 'color', hex: 'ff69b4' });
    expect(parseTheme('preset pink bubble royal-blue')).toMatchObject({
        mode: 'preset',
        scheme: 'Pink',
        bubble: 'Royal-Blue',
    });
    expect(parseTheme('bubble pink', true).mode).toBe('bubble');
    expect(parseTheme('', true).mode).toBe('wallpaper');
    expect(parseTheme('https://example.com/a.jpg').url).toBe('https://example.com/a.jpg');
    expect(() => parseTheme('reset bubble pink')).toThrow();
    expect(() => parseTheme('bubble unknown')).toThrow();
});

test('encodes protocol type, theme fields, timestamp and context with independent decoding', () => {
    const decoded = Message.decode(
        buildChatThemePayload({ solidColor: { color: '#ff69b4' } }, 123, {
            messageSecret: Buffer.alloc(32, 7),
        })
    );
    expect(decoded.protocolMessage.type).toBe(34);
    expect(decoded.protocolMessage.theme.timestamp.toNumber()).toBe(123);
    expect(decoded.protocolMessage.theme.solidColor).toMatchObject({
        light: 0xffff69b4,
        dark: 0xffff69b4,
    });
    expect(decoded.messageContextInfo.secret).toEqual(Buffer.alloc(32, 7));
    expect(
        Message.decode(buildChatThemePayload({ clear: true }, 123)).protocolMessage.theme.clear
    ).toBe(true);
    expect(() => buildChatThemePayload({ clear: true, colorSchemeId: 'Pink' })).toThrow();
    expect(() =>
        buildChatThemePayload({ customImage: { directPath: '/x', mediaKey: Buffer.alloc(31) } })
    ).toThrow();
});

test('wallpaper ciphertext decrypts with WhatsApp HKDF context and valid MAC/hashes', () => {
    const image = Buffer.from('fixed wallpaper fixture');
    const key = Buffer.alloc(32, 11);
    const result = encryptWallpaper(image, key);
    const expanded = Buffer.from(
        hkdfSync('sha256', key, Buffer.alloc(0), 'WhatsApp Chat Wallpaper Keys', 112)
    );
    const ciphertext = result.ciphertextHmac.subarray(0, -10);
    const decipher = createDecipheriv(
        'aes-256-cbc',
        expanded.subarray(16, 48),
        expanded.subarray(0, 16)
    );
    expect(Buffer.concat([decipher.update(ciphertext), decipher.final()])).toEqual(image);
    expect(result.ciphertextHmac.subarray(-10)).toEqual(
        createHmac('sha256', expanded.subarray(48, 80))
            .update(expanded.subarray(0, 16))
            .update(ciphertext)
            .digest()
            .subarray(0, 10)
    );
    expect(result.fileSha256).toEqual(createHash('sha256').update(image).digest());
    expect(result.fileEncSha256).toEqual(
        createHash('sha256').update(result.ciphertextHmac).digest()
    );
});

test.each(['pn', 'lid'])(
    'publishes raw theme after key commit and waits for ACK (%s)',
    async (mode) => {
        const sock = socket({ mode });
        installChatThemeHelper(sock);
        expect(sock.setThemGroup).toBe(sock.setThemeGroup);
        const id = await sock.setThemeGroup(group, { color: 'pink' });
        expect(typeof id).toBe('string');
        expect(sock.events.slice(0, 2)).toEqual(['commit', 'send']);
        expect(sock.authState.keys.set).toHaveBeenCalledTimes(1);
        const node = sock.sendNode.mock.calls[0][0];
        expect(node.attrs).toMatchObject({ type: 'media', addressing_mode: mode });
        expect(node.content[0].attrs.mediatype).toBe('chat_theme');
        expect(sock.payloads[0].protocolMessage.theme.solidColor.light).toBe(0xffff69b4);
        expect(sock.ws.eventNames()).toEqual([]);
        expect(sock.ev.listenerCount('connection.update')).toBe(0);
    }
);

test('preset and differing bubble are accepted in order without a second key distribution', async () => {
    const sock = socket();
    await setThemeGroup(sock, group, { theme: 'pink', bubble: 'royal-blue' });
    expect(sock.payloads.map((p) => p.protocolMessage.theme.scheme)).toEqual([
        'Pink',
        'Royal-Blue',
    ]);
    expect(sock.payloads[0].protocolMessage.theme.defaultWallpaper).toBeDefined();
    expect(sock.payloads[1].protocolMessage.theme.defaultWallpaper).toBeNull();
    expect(sock.createParticipantNodes).toHaveBeenCalledTimes(1);
    expect(sock.payloads[0].messageContextInfo.secret).not.toEqual(
        sock.payloads[1].messageContextInfo.secret
    );
});

test.each([
    ['403', 'ACK_REJECTED'],
    ['timeout', 'ACK_TIMEOUT'],
    ['close', 'ACK_CONNECTION'],
    ['throw', 'SEND'],
])('handles %s without retrying or marking key distribution accepted', async (ack, code) => {
    const sock = socket({ ack });
    await expect(
        setThemeGroup(sock, group, { color: 'pink' }, { ackTimeoutMs: 5 })
    ).rejects.toMatchObject({ code });
    expect(sock.sendNode).toHaveBeenCalledTimes(1);
    expect(sock.authState.keys.set).not.toHaveBeenCalled();
    expect(sock.ws.eventNames()).toEqual([]);
    expect(sock.ev.listenerCount('connection.update')).toBe(0);
});

test('reports partial success when bubble override is rejected', async () => {
    const sock = socket({ ack: 'second-rejected' });
    await expect(
        setThemeGroup(sock, group, { theme: 'pink', bubble: 'royal-blue' })
    ).rejects.toMatchObject({ code: 'ACK_REJECTED', acceptedMessageIds: [expect.any(String)] });
    expect(sock.sendNode).toHaveBeenCalledTimes(2);
});

test('locks concurrent changes to the same group and releases the lock after timeout', async () => {
    const sock = socket({ ack: 'timeout' });
    const first = setThemeGroup(sock, group, { color: 'pink' }, { ackTimeoutMs: 10 });
    const failure = expect(first).rejects.toMatchObject({ code: 'ACK_TIMEOUT' });
    await expect(setThemeGroup(sock, group, { reset: true })).rejects.toMatchObject({
        code: 'BUSY',
    });
    await failure;
    await expect(
        setThemeGroup(sock, group, { reset: true }, { ackTimeoutMs: 5 })
    ).rejects.toMatchObject({ code: 'ACK_TIMEOUT' });
});

test('fails before encryption for unsupported transport, bad identity or incomplete distribution', async () => {
    await expect(
        setThemeGroup({ transport: 'zapo' }, group, { color: 'pink' })
    ).rejects.toMatchObject({ code: 'SUPPORT' });
    const sock = socket();
    sock.authState.creds.me.lid = undefined;
    await expect(setThemeGroup(sock, group, { color: 'pink' })).rejects.toMatchObject({
        code: 'ADDRESSING',
    });
    expect(sock.signalRepository.encryptGroupMessage).not.toHaveBeenCalled();
    const incomplete = socket();
    incomplete.createParticipantNodes.mockResolvedValue({ nodes: [] });
    await expect(setThemeGroup(incomplete, group, { color: 'pink' })).rejects.toMatchObject({
        code: 'ENCRYPT',
    });
    expect(incomplete.sendNode).not.toHaveBeenCalled();
});

test('matches PN/LID admin identities and never grants non-admin permissions', () => {
    const sock = socket();
    expect(groupPermissions(sock, message(), metadata())).toEqual({
        allowed: true,
        botAdmin: true,
        restricted: false,
    });
    const visitor = message({ sender: '333@s.whatsapp.net', key: {} });
    expect(groupPermissions(sock, visitor, metadata()).allowed).toBe(false);
    expect(groupPermissions(sock, visitor, metadata(), true).allowed).toBe(true);
});

test('command authorizes fresh group admins and owners, blocks visitors and restricted non-admin bot', async () => {
    const sock = socket();
    const visitor = message({ sender: '333@s.whatsapp.net', key: {} });
    await command.execute(sock, visitor, [], 'pink');
    expect(visitor.reply).toHaveBeenCalledWith(expect.stringContaining('Hanya admin'));
    expect(sock.sendNode).not.toHaveBeenCalled();
    const owner = message({ sender: '333@s.whatsapp.net', key: {}, isOwner: true });
    await command.execute(sock, owner, [], 'pink');
    expect(sock.sendNode).toHaveBeenCalledTimes(1);
    expect(owner.reply).toHaveBeenCalledWith(expect.stringContaining('menerima perubahan'));
    const restricted = socket();
    const meta = metadata();
    meta.restrict = true;
    meta.participants[0].admin = null;
    restricted.groupMetadata.mockResolvedValue(meta);
    const m = message();
    await command.execute(restricted, m, [], 'pink');
    expect(m.reply).toHaveBeenCalledWith(expect.stringContaining('Bot harus admin'));
    expect(restricted.sendNode).not.toHaveBeenCalled();
});

test('help/list work on zapo and an uninstalled theme transport requests a reload', async () => {
    const sock = { transport: 'zapo', groupMetadata: async () => metadata() };
    const m = message();
    await command.execute(sock, m, [], 'help');
    expect(m.reply).toHaveBeenLastCalledWith(expect.stringContaining('*Tema grup*'));
    await command.execute(sock, m, [], 'list');
    expect(m.reply).toHaveBeenLastCalledWith(expect.stringContaining('royal-blue-tonal'));
    await command.execute(sock, m, [], 'pink');
    expect(m.reply).toHaveBeenLastCalledWith(expect.stringContaining('Muat ulang proses bot'));
});

test('command uploads reply wallpaper with bubble and confirms only after ACK', async () => {
    const sock = socket();
    sock.refreshMediaConn = jest.fn(async () => ({
        auth: 'test',
        hosts: [{ hostname: 'mmg.whatsapp.net' }],
    }));
    const image = await sharp({
        create: { width: 2, height: 2, channels: 3, background: '#ff69b4' },
    })
        .png()
        .toBuffer();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ direct_path: '/wallpaper/test' }),
    });
    const m = message({
        quoted: { mtype: 'imageMessage', mimetype: 'image/png', download: async () => image },
    });
    await command.execute(sock, m, [], 'gambar bubble royal-blue');
    expect(globalThis.fetch.mock.calls[0][0]).toContain('/mms/chat-wallpaper-image/');
    expect(sock.payloads[0].protocolMessage.theme).toMatchObject({
        scheme: 'Royal-Blue',
        customImage: { path: '/wallpaper/test' },
    });
    expect(m.reply).toHaveBeenCalledWith(expect.stringContaining('menerima perubahan'));
});

test('media validation rejects oversized streams/stickers/corrupt images and preserves valid bytes', async () => {
    const download = jest.fn(async function* () {
        yield Buffer.alloc(MAX_IMAGE_BYTES);
        yield Buffer.from('x');
    });
    await expect(
        readImage(
            { mtype: 'imageMessage', mediaKey: Buffer.alloc(32), directPath: '/test' },
            { download }
        )
    ).rejects.toMatchObject({ code: 'IMAGE' });
    await expect(
        readImage({ mtype: 'stickerMessage', mimetype: 'image/webp' })
    ).rejects.toMatchObject({ code: 'IMAGE' });
    await expect(normalizeWallpaper(Buffer.from('invalid'))).rejects.toMatchObject({
        code: 'IMAGE',
    });
    const image = await sharp({
        create: { width: 1, height: 1, channels: 3, background: '#ffffff' },
    })
        .png()
        .toBuffer();
    await expect(normalizeWallpaper(image)).resolves.toEqual(image);
});
