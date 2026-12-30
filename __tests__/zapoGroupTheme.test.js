import { jest } from '@jest/globals';
import { EventEmitter } from 'node:events';
import {
    createNoopLogger,
    createStore,
    parseSignalAddressFromJid,
    unpadPkcs7,
    WaClient,
} from 'zapo-js';
import { proto } from 'zapo-js/proto';
import { SenderKeyManager } from 'zapo-js/signal';
import { SenderKeyMemoryStore } from 'zapo-js/store';
import { WaNodeOrchestrator } from 'zapo-js/transport';
import sharp from 'sharp';
import { zapoGroupThemePlugin } from '../src/wa/zapoGroupTheme.js';
import { createZapoFacade } from '../src/wa/zapoAdapter.js';
import { buildChatThemePayload } from '../src/lib/group-theme.js';
import command from '../src/commands/group/theme.js';

const jid = '123456@g.us';
const logger = createNoopLogger();

function makeTransport({ mode = 'lid', ack = 'ok', encType = 'msg' } = {}) {
    const credentials = { meJid: '111:1@s.whatsapp.net', meLid: '100:1@lid', signedIdentity: {} };
    const me = mode === 'lid' ? credentials.meLid : credentials.meJid;
    const peer = mode === 'lid' ? '200:2@lid' : '222:2@s.whatsapp.net';
    const sender = parseSignalAddressFromJid(me);
    const metadata = {
        id: jid,
        addressingMode: mode,
        restrict: true,
        participants: [
            { id: '100@lid', phoneNumber: '111@s.whatsapp.net', admin: 'admin' },
            { id: '200@lid', phoneNumber: '222@s.whatsapp.net', admin: 'admin' },
        ],
    };
    const store = new SenderKeyMemoryStore();
    const manager = new SenderKeyManager(store);
    const receiver = new SenderKeyManager(new SenderKeyMemoryStore());
    const payloads = [];
    const nodes = [];
    const zapo = new EventEmitter();
    let connected = true;
    let cachedMedia;
    const orchestrator = new WaNodeOrchestrator({
        logger,
        sendNode: async (node) => {
            nodes.push(node);
            // The real sender-key state must already have advanced before send.
            const record = await store.getDeviceSenderKey(jid, sender);
            expect(record.iteration).toBe(nodes.length);
            if (ack === 'timeout') return;
            if (ack === 'close') {
                orchestrator.clearPending(new Error('connection closed'));
                return;
            }
            if (ack === 'throw') throw new Error('socket send failed');
            const rejected = ack === '403' || (ack === 'second-rejected' && nodes.length === 2);
            const response = {
                tag: 'ack',
                attrs: {
                    id: node.attrs.id,
                    class: 'message',
                    from: jid,
                    ...(rejected ? { error: '403' } : {}),
                },
            };
            if (ack === 'wrong-from') response.attrs.from = '999@g.us';
            if (ack === 'child-error')
                response.content = [{ tag: 'error', attrs: { code: '479' } }];
            if (!rejected) {
                const decrypted = await receiver.decryptGroupMessage({
                    groupId: jid,
                    sender,
                    ciphertext: node.content[0].content,
                });
                payloads.push(Buffer.from(unpadPkcs7(decrypted)));
            }
            orchestrator.tryResolvePending(response);
        },
    });
    const deps = {
        senderKeyManager: manager,
        signalDeviceSync: {
            syncDeviceList: jest.fn(async (users) =>
                users.map((user) => ({
                    jid: user,
                    deviceJids: [
                        user === (mode === 'lid' ? '100@lid' : '111@s.whatsapp.net') ? me : peer,
                    ],
                }))
            ),
        },
        sessionResolver: {
            ensureSessionsBatch: jest.fn(async (devices) =>
                devices.map((device) => ({
                    jid: device,
                    address: parseSignalAddressFromJid(device),
                    session: {},
                }))
            ),
        },
        signalProtocol: {
            encryptMessagesBatch: jest.fn(async (requests) => {
                // This checks the distribution wrapper independently of our sender:
                // install its native protobuf payload on a separate native manager.
                for (const request of requests) {
                    const message = proto.Message.decode(unpadPkcs7(request.plaintext));
                    await receiver.processSenderKeyDistributionPayload(
                        jid,
                        sender,
                        message.senderKeyDistributionMessage.axolotlSenderKeyDistributionMessage
                    );
                }
                return requests.map(() => ({
                    type: encType,
                    ciphertext: Buffer.from('session-encrypted-distribution'),
                }));
            }),
        },
        mediaMessageBuildOptions: {
            getMediaConnCache: () => cachedMedia,
            setMediaConnCache: (media) => {
                cachedMedia = media;
            },
            queryWithContext: jest.fn(async () => ({
                tag: 'iq',
                attrs: { type: 'result' },
                content: [
                    {
                        tag: 'media_conn',
                        attrs: { auth: 'test-media-auth', ttl: '3600' },
                        content: [{ tag: 'host', attrs: { hostname: 'mmg.whatsapp.net' } }],
                    },
                ],
            })),
        },
    };
    jest.spyOn(manager, 'markSenderKeyDistributed');
    Object.assign(zapo, {
        getState: () => ({ connected, registered: true }),
        getCredentials: () => credentials,
        lowlevel: { query: jest.fn((node, timeout) => orchestrator.query(node, timeout)) },
        group: {
            queryGroupMetadata: jest.fn(async () => ({
                ...metadata,
                jid,
                participants: metadata.participants.map((p) => ({
                    ...p,
                    jid: p.id,
                    isAdmin: p.admin === 'admin',
                })),
            })),
        },
        message: { send: jest.fn(), download: jest.fn(), downloadToFile: jest.fn() },
        presence: { subscribe: jest.fn() },
    });
    const plugin = zapoGroupThemePlugin();
    zapo.groupTheme = plugin.setup({ client: zapo, deps, logger });
    const facade = createZapoFacade({ zapo, store: { destroy: jest.fn() }, reconnect: false });
    zapo.emit('connection', { status: 'open' });
    return {
        zapo,
        facade,
        plugin,
        deps,
        manager,
        credentials,
        metadata,
        sender,
        nodes,
        payloads,
        peer,
        store,
        orchestrator,
        disconnect: () => {
            connected = false;
        },
    };
}

beforeEach(() => jest.spyOn(console, 'info').mockImplementation(() => {}));
afterEach(() => jest.restoreAllMocks());

test.each(['pn', 'lid'])(
    'native Zapo encryption preserves theme wire bytes and shares sender state (%s)',
    async (mode) => {
        const t = makeTransport({ mode, encType: 'pkmsg' });
        const payload = buildChatThemePayload(
            { colorSchemeId: 'Pink', defaultWallpaper: {} },
            123,
            { messageSecret: Buffer.alloc(32, 7) }
        );
        await t.facade.publishChatTheme(jid, payload, t.metadata);
        expect(t.payloads).toEqual([payload]);
        const node = t.nodes[0];
        expect(node.attrs).toMatchObject({ type: 'media', addressing_mode: mode });
        expect(node.content[0].attrs).toEqual({ v: '2', type: 'skmsg', mediatype: 'chat_theme' });
        expect(node.content.find((n) => n.tag === 'participants').content[0].attrs.jid).toBe(
            t.peer
        );
        expect(node.content.some((n) => n.tag === 'device-identity')).toBe(true);
        expect(
            await t.manager.filterParticipantsNeedingDistribution(
                jid,
                (await t.store.getDeviceSenderKey(jid, t.sender)).keyId,
                [parseSignalAddressFromJid(t.peer)]
            )
        ).toEqual([]);
        expect(t.orchestrator.hasPending()).toBe(false);
    }
);

test('same sender-key ratchet is used by theme sends and normal Zapo encryption', async () => {
    const t = makeTransport();
    const normal = await t.manager.prepareGroupEncryption(
        jid,
        t.sender,
        Buffer.from('ordinary message')
    );
    // The native sequence has already consumed iteration 0 for an ordinary send.
    t.nodes.push({ ordinary: true });
    const payload = buildChatThemePayload({ clear: true }, 123);
    await t.facade.publishChatTheme(jid, payload, t.metadata);
    expect((await t.store.getDeviceSenderKey(jid, t.sender)).iteration).toBe(2);
    expect((await t.store.getDeviceSenderKey(jid, t.sender)).keyId).toBe(normal.keyId);
    expect(t.payloads).toEqual([payload]);
});

test.each([
    ['403', 'ACK_REJECTED'],
    ['child-error', 'ACK_REJECTED'],
    ['timeout', 'ACK_TIMEOUT'],
    ['close', 'ACK_CONNECTION'],
    ['throw', 'ACK_CONNECTION'],
    ['wrong-from', 'ACK_CONNECTION'],
])('handles %s with no retry or sender-key delivery bookkeeping', async (ack, code) => {
    const t = makeTransport({ ack });
    await expect(
        t.facade.setThemeGroup(
            jid,
            { color: 'pink' },
            // Short only where the timeout is the point: a slow machine must not hit it first.
            { metadata: t.metadata, ackTimeoutMs: ack === 'timeout' ? 5 : undefined }
        )
    ).rejects.toMatchObject({ code });
    expect(t.nodes).toHaveLength(1);
    expect(t.manager.markSenderKeyDistributed).not.toHaveBeenCalled();
    expect(t.orchestrator.hasPending()).toBe(false);
});

test('preset + bubble runs through Zapo sequentially and reports partial acceptance', async () => {
    const t = makeTransport({ ack: 'second-rejected' });
    await expect(
        t.facade.setThemeGroup(
            jid,
            { theme: 'pink', bubble: 'royal-blue' },
            { metadata: t.metadata }
        )
    ).rejects.toMatchObject({
        code: 'ACK_REJECTED',
        serverCode: '403',
        acceptedMessageIds: [expect.any(String)],
    });
    expect(t.nodes).toHaveLength(2);
    expect(t.nodes[1].content.find((n) => n.tag === 'participants')).toBeUndefined();
    expect(t.manager.markSenderKeyDistributed).toHaveBeenCalledTimes(1);
});

test('incomplete device/session lists are rejected before sending', async () => {
    const missing = makeTransport();
    missing.deps.signalDeviceSync.syncDeviceList.mockResolvedValue([]);
    await expect(
        missing.facade.setThemeGroup(jid, 'pink', { metadata: missing.metadata })
    ).rejects.toMatchObject({ code: 'ENCRYPT' });
    expect(missing.nodes).toHaveLength(0);
    const partial = makeTransport();
    partial.deps.sessionResolver.ensureSessionsBatch.mockResolvedValue([]);
    await expect(
        partial.facade.setThemeGroup(jid, 'pink', { metadata: partial.metadata })
    ).rejects.toMatchObject({ code: 'ENCRYPT' });
    expect(partial.nodes).toHaveLength(0);
});

test('wrong PN/LID devices and disconnected/disposed transports fail closed', async () => {
    const t = makeTransport();
    t.deps.signalDeviceSync.syncDeviceList.mockImplementation(async (users) =>
        users.map((user) => ({ jid: user, deviceJids: ['999:1@lid'] }))
    );
    await expect(
        t.facade.setThemeGroup(jid, 'pink', { metadata: t.metadata })
    ).rejects.toMatchObject({ code: 'ADDRESSING' });
    t.disconnect();
    await expect(
        t.facade.setThemeGroup(jid, 'pink', { metadata: t.metadata })
    ).rejects.toMatchObject({ code: 'CONNECTION' });
    const disposed = makeTransport();
    await disposed.plugin.dispose(disposed.zapo.groupTheme);
    await expect(
        disposed.facade.setThemeGroup(jid, 'pink', { metadata: disposed.metadata })
    ).rejects.toMatchObject({ code: 'CONNECTION' });
});

test('uses Zapo media connection cache and supports forced refresh for CDN auth failures', async () => {
    const t = makeTransport();
    expect((await t.facade.refreshMediaConn()).hosts[0].hostname).toBe('mmg.whatsapp.net');
    await t.facade.refreshMediaConn();
    expect(t.deps.mediaMessageBuildOptions.queryWithContext).toHaveBeenCalledTimes(1);
    await t.facade.refreshMediaConn(true);
    expect(t.deps.mediaMessageBuildOptions.queryWithContext).toHaveBeenCalledTimes(2);
});

test('actual command sends wallpaper + bubble through the Zapo facade', async () => {
    const t = makeTransport();
    t.zapo.emit('connection', { status: 'open' });
    const image = await sharp({
        create: { width: 2, height: 2, channels: 3, background: '#ff69b4' },
    })
        .png()
        .toBuffer();
    jest.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ direct_path: '/wallpaper/zapo-test' }),
    });
    const message = {
        isGroup: true,
        chat: jid,
        sender: '222@s.whatsapp.net',
        key: { participant: '200@lid' },
        quoted: { mtype: 'imageMessage', download: async () => image },
        reply: jest.fn(),
    };
    await command.execute(t.facade, message, [], 'gambar bubble royal-blue');
    expect(t.nodes).toHaveLength(1);
    expect(message.reply).toHaveBeenCalledWith(expect.stringContaining('menerima perubahan'));
    expect(t.zapo.message.send).not.toHaveBeenCalled();
    expect(globalThis.fetch.mock.calls[0][0]).toContain('/mms/chat-wallpaper-image/');
});

test('registered native WaClient installs plugin without Baileys credentials and disposes it', async () => {
    const store = createStore();
    const client = new WaClient(
        { store, sessionId: 'theme-test', plugins: [zapoGroupThemePlugin()] },
        logger
    );
    try {
        expect(typeof client.groupTheme.publish).toBe('function');
        expect(() => client.groupTheme.assertConnected()).toThrow('Koneksi WhatsApp');
        await client.disconnect();
        expect(client.groupTheme).toBeUndefined();
    } finally {
        await store.destroy();
    }
});
