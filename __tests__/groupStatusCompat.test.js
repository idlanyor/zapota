import { jest } from '@jest/globals';
import { createNoopLogger, createStore, unpadPkcs7, WaClient, WaMediaCrypto } from 'zapo-js';
import { proto as zapoProto } from 'zapo-js/proto';
import { proto } from 'baileys';
import sharp from 'sharp';
import { attachGroupStatusCompat } from '../src/lib/groupStatusCompat.js';
import { createZapoFacade } from '../src/wa/zapoAdapter.js';
import command from '../src/commands/group/groupstatus.js';

const group = '123456@g.us';
const meta = { tag: 'meta', attrs: { is_group_status: 'true', origin: 'group_status' } };
const makeSocket = () => {
    const sock = {
        user: { id: '111:1@s.whatsapp.net' },
        sendMessage: jest.fn(async () => ({ key: { id: 'normal' } })),
        relayMessage: jest.fn(async () => ({ key: { id: 'status' } })),
    };
    attachGroupStatusCompat(sock);
    return sock;
};

test.each(['extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage'])(
    'marks %s as a group status and retains metadata/secrets through protobuf',
    async (kind) => {
        const sock = makeSocket();
        const body = {
            [kind]: {
                ...(kind === 'extendedTextMessage' ? { text: 'test' } : { caption: 'test' }),
                contextInfo: { mentionedJid: ['222@s.whatsapp.net'] },
            },
        };
        await sock.sendMessage(group, { groupStatusMessage: { message: body } });
        const [jid, message, options] = sock.relayMessage.mock.calls[0];
        expect(jid).toBe(group);
        const decoded = proto.Message.decode(proto.Message.encode(message).finish());
        const inner = decoded.groupStatusMessageV2.message;
        expect(inner[kind].contextInfo).toMatchObject({
            isGroupStatus: true,
            mentionedJid: ['222@s.whatsapp.net'],
        });
        expect(decoded.messageContextInfo.messageSecret).toHaveLength(32);
        expect(inner.messageContextInfo.messageSecret).toEqual(
            decoded.messageContextInfo.messageSecret
        );
        expect(options.additionalNodes).toEqual([meta]);
        expect(body[kind].contextInfo.isGroupStatus).toBeUndefined();
    }
);

test('plain text is promoted to extendedTextMessage; styled text preserves color/font', async () => {
    const sock = makeSocket();
    await sock.sendGroupStatus(group, { message: { conversation: 'plain' } });
    expect(
        sock.relayMessage.mock.calls[0][1].groupStatusMessageV2.message.extendedTextMessage
    ).toMatchObject({ text: 'plain', contextInfo: { isGroupStatus: true } });
    await sock.sendGroupStatus(group, { text: 'styled', backgroundColor: '#25D366', font: 1 });
    expect(
        sock.relayMessage.mock.calls[1][1].groupStatusMessageV2.message.extendedTextMessage
    ).toMatchObject({
        text: 'styled',
        backgroundArgb: 0xff25d366,
        font: 1,
        contextInfo: { isGroupStatus: true },
    });
});

test('merges status meta once and preserves caller nodes/options without mutation', async () => {
    const sock = makeSocket();
    const options = {
        messageId: 'status-id',
        additionalAttributes: { test: 'yes' },
        customNodes: [
            {
                tag: 'meta',
                attrs: { test: '1', origin: 'wrong' },
                content: [{ tag: 'child', attrs: {} }],
            },
            { tag: 'other', attrs: {} },
        ],
    };
    const original = structuredClone(options);
    await sock.giftedStatus.sendGroupStatus(group, { text: 'status' }, options);
    const relay = sock.relayMessage.mock.calls[0][2];
    expect(relay.messageId).toBe('status-id');
    expect(relay.additionalAttributes).toEqual(options.additionalAttributes);
    expect(relay.additionalNodes).toEqual([
        { tag: 'other', attrs: {} },
        {
            tag: 'meta',
            attrs: { test: '1', is_group_status: 'true', origin: 'group_status' },
            content: [{ tag: 'child', attrs: {} }],
        },
    ]);
    expect(relay.customNodes).toBeUndefined();
    expect(options).toEqual(original);
});

test('ordinary messages bypass the status wrapper and private targets fail before relay', async () => {
    const send = jest.fn();
    const sock = { user: { id: '111@s.whatsapp.net' }, sendMessage: send, relayMessage: jest.fn() };
    attachGroupStatusCompat(sock);
    attachGroupStatusCompat(sock);
    await sock.sendMessage(group, { text: 'ordinary' }, { test: true });
    expect(send).toHaveBeenCalledWith(group, { text: 'ordinary' }, { test: true });
    await expect(sock.sendGroupStatus('222@s.whatsapp.net', { text: 'status' })).rejects.toThrow(
        'JID grup'
    );
    expect(sock.relayMessage).not.toHaveBeenCalled();
});

test('reaction failures do not block publishing or hide the original 420 error', async () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
        const m = {
            isGroup: true,
            chat: group,
            react: jest.fn(async () => {
                throw new Error('reaction nack');
            }),
            reply: jest.fn(async () => {}),
        };
        const sock = { sendMessage: jest.fn(async () => {}) };
        await command.execute(sock, m, [], 'test');
        expect(sock.sendMessage).toHaveBeenCalledTimes(1);
        expect(m.reply).toHaveBeenLastCalledWith(expect.stringContaining('UpStatus'));
        sock.sendMessage.mockRejectedValue(new Error('negative publish ack: error=420'));
        await command.execute(sock, m, [], 'test');
        expect(m.reply).toHaveBeenLastCalledWith(expect.stringContaining('error=420'));
    } finally {
        warn.mockRestore();
        error.mockRestore();
    }
});

test.each([
    ['text', { text: 'native Zapo status', backgroundColor: '#25D366' }, 'extendedTextMessage'],
    ['image', { caption: 'image' }, 'imageMessage'],
    [
        'video',
        {
            caption: 'video',
            mimetype: 'video/mp4',
            seconds: 2,
            width: 320,
            height: 240,
            jpegThumbnail: Buffer.from('thumb'),
        },
        'videoMessage',
    ],
    [
        'audio',
        {
            ptt: true,
            mimetype: 'audio/ogg; codecs=opus',
            seconds: 2,
            waveform: Buffer.from([2, 5]),
        },
        'audioMessage',
    ],
])(
    'native Zapo dispatch preserves the routing meta and decryptable %s status content',
    async (label, content, kind) => {
        const store = createStore({
            providers: { auth: 'memory', signal: 'memory', preKey: 'memory', senderKey: 'memory' },
        });
        let deps;
        const client = new WaClient(
            {
                store,
                sessionId: `status-${label}`,
                plugins: [
                    {
                        id: 'status-test',
                        setup: (ctx) => {
                            deps = ctx.deps;
                        },
                    },
                ],
            },
            createNoopLogger()
        );
        const nativeGroup = {
            jid: group,
            addressingMode: 'lid',
            participants: [
                { jid: '100@lid', isAdmin: true },
                { jid: '200@lid', isAdmin: true },
            ],
        };
        const credentials = { meJid: '111:1@s.whatsapp.net', meLid: '100:1@lid' };
        const plaintexts = [];
        const nodes = [];
        const uploads = [];
        const spies = [];
        const mock = (target, method, impl) => {
            spies.push(jest.spyOn(target, method).mockImplementation(impl));
        };
        try {
            const source =
                label === 'image'
                    ? await sharp({
                          create: { width: 48, height: 32, channels: 3, background: 'red' },
                      })
                          .png()
                          .toBuffer()
                    : Buffer.from(`original ${label} bytes`);
            mock(client.message, 'upload', async (bytes, { type, mimetype }) => {
                expect(Buffer.isBuffer(bytes)).toBe(true);
                expect(type).toBe(label === 'audio' ? 'ptt' : label);
                if (label !== 'image') expect(bytes).toEqual(source);
                const mediaKey = Buffer.alloc(32, 7);
                const { ciphertextHmac, ...fields } = await WaMediaCrypto.encryptBytes(
                    type,
                    mediaKey,
                    bytes
                );
                uploads.push(ciphertextHmac);
                return {
                    ...fields,
                    mediaKey,
                    mimetype,
                    fileLength: bytes.length,
                    mediaKeyTimestamp: 1,
                    url: 'https://mmg.whatsapp.net/test',
                    directPath: '/test',
                };
            });
            const initial = await deps.authClient.loadOrCreateCredentials();
            await store.session(`status-${label}`).auth.save({ ...initial, ...credentials });
            await deps.authClient.loadOrCreateCredentials();
            mock(deps.groupCoordinator, 'queryGroupMetadata', async () => nativeGroup);
            mock(deps.signalDeviceSync, 'syncDeviceList', async (users) =>
                users.map((jid) => ({
                    jid,
                    deviceJids: [jid === '100@lid' ? '100:1@lid' : '200:2@lid'],
                }))
            );
            mock(deps.sessionResolver, 'ensureSessionsBatch', async (jids) =>
                jids.map((jid) => ({
                    jid,
                    address: { user: '200', server: 'lid', device: 2 },
                    session: {},
                }))
            );
            mock(deps.signalProtocol, 'encryptMessagesBatch', async (requests) =>
                requests.map(() => ({
                    type: 'msg',
                    ciphertext: Buffer.from('distribution'),
                    baseKey: null,
                }))
            );
            const prepare = deps.senderKeyManager.prepareGroupEncryption.bind(
                deps.senderKeyManager
            );
            mock(
                deps.senderKeyManager,
                'prepareGroupEncryption',
                async (group, sender, plaintext) => {
                    plaintexts.push(Buffer.from(unpadPkcs7(plaintext)));
                    return prepare(group, sender, plaintext);
                }
            );
            mock(deps.messageClient, 'publishNode', async (node) => {
                nodes.push(node);
                return {
                    id: node.attrs.id,
                    attempts: 1,
                    ack: {},
                    ackNode: { tag: 'ack', attrs: { id: node.attrs.id, class: 'message' } },
                };
            });
            const facade = createZapoFacade({ zapo: client, store, reconnect: false });
            facade.user = { id: credentials.meJid, lid: credentials.meLid };
            await facade.sendGroupStatus(
                group,
                label === 'text' ? content : { ...content, [label]: source }
            );
            expect(nodes).toHaveLength(1);
            expect(nodes[0].content.filter((node) => node.tag === 'meta')).toEqual([meta]);
            const decoded = zapoProto.Message.decode(plaintexts[0]);
            const body = decoded.groupStatusMessageV2.message[kind];
            expect(body.contextInfo.isGroupStatus).toBe(true);
            expect(decoded.groupStatusMessageV2.message.messageContextInfo.messageSecret).toEqual(
                decoded.messageContextInfo.messageSecret
            );
            expect(uploads).toHaveLength(label === 'text' ? 0 : 1);
            if (label !== 'text') {
                expect(body.directPath).toBe('/test');
                const { plaintext: decrypted } = await WaMediaCrypto.decryptBytes(
                    label,
                    body.mediaKey,
                    uploads[0],
                    body.fileSha256,
                    body.fileEncSha256
                );
                if (label === 'image') {
                    expect(await sharp(decrypted).metadata()).toMatchObject({
                        format: 'jpeg',
                        width: 48,
                        height: 32,
                    });
                    expect(body.caption).toBe('image');
                } else {
                    expect(Buffer.from(decrypted)).toEqual(source);
                    expect(body.seconds).toBe(2);
                }
            }
        } finally {
            spies.forEach((spy) => spy.mockRestore());
            await client.disconnect();
            await store.destroy();
        }
    }
);
