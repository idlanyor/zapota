import { randomBytes } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createSqliteStore } from '@zapo-js/store-sqlite';
import { createNoopLogger, createStore, proto, unwrapMessage, WaClient } from 'zapo-js';
import { attachGroupMetadataPatch } from '../lib/groupMetadataPatch.js';
import { installChatThemeHelper, ThemeError } from '../lib/group-theme.js';
import { attachGroupStatusCompat } from '../lib/groupStatusCompat.js';
import { attachListMessageCompat } from '../lib/listMessageCompat.js';
import { createCallPlayback } from './callPlayback.js';
import { jidNormalizedUser } from './helpers.js';
import { zapoGroupThemePlugin } from './zapoGroupTheme.js';

const PROVIDERS = {
    auth: 'sqlite',
    signal: 'sqlite',
    preKey: 'sqlite',
    session: 'sqlite',
    identity: 'sqlite',
    senderKey: 'sqlite',
    appState: 'sqlite',
    privacyToken: 'sqlite',
    messages: 'sqlite',
    threads: 'sqlite',
    contacts: 'sqlite',
};

const CACHE_PROVIDERS = {
    retry: 'sqlite',
    groupMetadata: 'sqlite',
    chatMetadata: 'sqlite',
    deviceList: 'sqlite',
    messageSecret: 'sqlite',
};

const STATUS_CODES = {
    stream_error_replaced: 440,
    stream_error_device_removed: 401,
    stream_error_force_logout: 401,
    failure_not_authorized: 401,
    failure_locked: 403,
    failure_banned: 403,
    failure_client_too_old: 405,
    failure_service_unavailable: 503,
    stream_error_force_login: 515,
};

const asKey = (value) => value?.key || value;

const mediaSource = async (value) => {
    const source = value?.url ?? value;
    if (typeof source !== 'string' || !/^https?:\/\//i.test(source)) return source;
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Media download failed: HTTP ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
};

const zapoOptions = (content, options) => {
    const quoted = options?.quoted || content?.quoted;
    const rawContextInfo = {
        ...(content?.contextInfo || {}),
        ...(options?.contextInfo || {}),
    };
    const result = {
        quote: quoted ? asKey(quoted) : undefined,
        mentions: options?.mentions || content?.mentions,
        contextInfo: Object.keys(rawContextInfo).length > 0 ? { raw: rawContextInfo } : undefined,
    };
    if (content?.edit) result.editKey = asKey(content.edit);
    return result;
};

const zapoContent = async (content) => {
    if (typeof content === 'string') return content;
    if (!content || typeof content !== 'object')
        throw new TypeError('Message content must be an object or string');

    if (typeof content.text === 'string') return { type: 'text', text: content.text };
    if (content.react) {
        return {
            type: 'reaction',
            emoji: content.react.text || '',
            target: asKey(content.react.key),
        };
    }
    if (content.delete) return { type: 'revoke', target: asKey(content.delete) };
    if (content.poll) {
        return {
            type: 'poll',
            name: content.poll.name,
            options: content.poll.values || content.poll.options || [],
            selectableCount: content.poll.selectableCount,
            hideParticipantName: content.poll.hideParticipantName,
        };
    }

    for (const type of ['image', 'video', 'audio', 'document', 'sticker']) {
        if (content[type] == null) continue;
        return {
            type,
            media: await mediaSource(content[type]),
            mimetype: content.mimetype,
            caption: content.caption,
            fileName: content.fileName,
            ptt: content.ptt,
            gifPlayback: content.gifPlayback,
            seconds: content.seconds,
        };
    }

    if (content.groupInvite) {
        return {
            groupInviteMessage: {
                groupJid: content.groupInvite.jid,
                inviteCode: content.groupInvite.inviteCode,
                inviteExpiration: content.groupInvite.inviteExpiration,
                groupName: content.groupInvite.subject,
                caption: content.groupInvite.text,
            },
        };
    }

    return content;
};

/**
 * Extra stanza nodes callers pass for interactive messages (written for
 * Baileys), adjusted for zapo-js 1.12. Checked on phones on 2026-11-18:
 *   - zapo already adds its own <biz> node for list, buttons and native-flow
 *     messages; a second <biz> makes WhatsApp clients drop the message.
 *     Carousels get no <biz> from zapo (their buttons sit inside the cards),
 *     so the caller's <biz> is kept there.
 *   - <bot biz_bot="1"> makes private chats drop interactive messages.
 * Other messages keep their nodes unchanged.
 */
export const sanitizeCustomNodes = (message, nodes) => {
    if (!Array.isArray(nodes) || nodes.length === 0) return nodes;
    const inner = unwrapMessage(message || {});
    const interactive = Boolean(
        inner.listMessage || inner.buttonsMessage || inner.interactiveMessage
    );
    if (!interactive) return nodes;
    const zapoAddsBiz = Boolean(
        inner.listMessage || inner.buttonsMessage || inner.interactiveMessage?.nativeFlowMessage
    );
    const kept = nodes.filter(
        (node) =>
            !(node?.tag === 'bot' && node.attrs?.biz_bot) && !(zapoAddsBiz && node?.tag === 'biz')
    );
    return kept.length > 0 ? kept : undefined;
};

const baileysMessage = (event) => ({
    key: { ...event.key },
    message: event.message,
    messageTimestamp: event.timestampSeconds,
    pushName: event.pushName,
    broadcast: event.key.isBroadcast,
    participant: event.key.participant,
    rawNode: event.rawNode,
    __zapoEvent: event,
});

const baileysGroup = (metadata) => ({
    ...metadata,
    id: metadata.jid,
    participants: metadata.participants.map((participant) => ({
        ...participant,
        id: participant.jid,
        admin: participant.isSuperAdmin ? 'superadmin' : participant.isAdmin ? 'admin' : null,
    })),
});

const baileysParticipantResults = (results) =>
    results.map((result) => ({
        status: result.status === 'ok' ? '200' : String(result.code),
        jid: result.jid,
        content: result.raw,
    }));

const baileysNewsletterMetadata = (metadata) => ({
    id: metadata.jid,
    jid: metadata.jid,
    inviteCode: metadata.invite,
    state: { type: metadata.state },
    name: metadata.name,
    nameUpdateTime: metadata.nameUpdateTime,
    description: metadata.description,
    subscribersCount: metadata.subscribersCount,
    verification: metadata.verification,
    picture: metadata.picture?.url,
    preview: metadata.preview?.url,
    creation_time: metadata.creationTime,
    thread_metadata: {
        id: metadata.jid,
        name: { text: metadata.name },
        description: { text: metadata.description },
        subscribers_count: String(metadata.subscribersCount ?? ''),
        creation_time: String(metadata.creationTime ?? ''),
        state: { type: metadata.state },
    },
    viewer_metadata: metadata.viewerRole
        ? {
              role: metadata.viewerRole,
              mute_admin: metadata.mutedAdmin,
              mute_follower: metadata.mutedFollower,
          }
        : undefined,
});

const disconnectError = (event) => {
    const statusCode = event.code ?? STATUS_CODES[event.reason] ?? (event.isLogout ? 401 : 500);
    const error = new Error(event.reason || 'Zapo connection closed');
    error.output = { statusCode, payload: { statusCode, error: event.reason } };
    return error;
};

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const generateMessageTag = () => `${Date.now()}.--${randomBytes(8).toString('base64url')}`;

export const createZapoFacade = ({
    zapo,
    store,
    sessionId = 'default',
    reconnect = true,
    reconnectBaseMs = 1_000,
    reconnectMaxMs = 30_000,
}) => {
    if (!zapo || !store) throw new TypeError('zapo and store are required');
    if (!sessionId || typeof sessionId !== 'string')
        throw new TypeError('sessionId must be a stable non-empty string');

    const ev = new EventEmitter();
    const names = new Map();
    const presenceSubscriptions = new Set();
    let stopped = false;
    let destroyed = false;
    let reconnectAttempt = 0;
    let reconnectTask;

    const themeTransport = () => {
        if (!zapo.groupTheme) {
            throw new ThemeError(
                'CONNECTION',
                'Transport tema Zapo belum tersedia. Coba setelah bot tersambung kembali.'
            );
        }
        return zapo.groupTheme;
    };

    const facade = {
        ev,
        transport: 'zapo',
        assertChatThemeSupport: () => themeTransport().assertConnected(),
        publishChatTheme: (jid, payload, metadata, options) =>
            themeTransport().publish(jid, payload, metadata, options),
        refreshMediaConn: (force) => themeTransport().refreshMediaConn(force),
        authState: { creds: { registered: zapo.getState().registered } },
        user: {},
        message: {
            download: (source, options) => zapo.message.download(source, options),
            downloadToFile: (source, filePath, options) =>
                zapo.message.downloadToFile(source, filePath, options),
        },
        connect: () => zapo.connect(),
        sendMessage: async (jid, content, options = {}) => {
            const converted = await zapoContent(content);
            const sendOptions = zapoOptions(content, options);
            const messageSecret = content?.poll ? randomBytes(32) : undefined;
            if (messageSecret) sendOptions.messageSecret = messageSecret;
            const result = await zapo.message.send(jid, converted, sendOptions);
            const message = messageSecret
                ? { ...converted, messageContextInfo: { messageSecret } }
                : converted;
            return {
                key: { remoteJid: jid, fromMe: true, id: result.id },
                message,
                messageTimestamp: Math.floor(Date.now() / 1000),
            };
        },
        relayMessage: async (jid, message, options = {}) => {
            // AI Rich (botForwardedMessage.richResponseMessage) goes out as-is: zapo
            // already sends it as a text stanza, and adding a `conversation`
            // fallback next to it made phones drop the whole message.
            const messageToSend = message;
            const result = await zapo.message.send(jid, messageToSend, {
                id: options.messageId,
                customNodes: sanitizeCustomNodes(
                    messageToSend,
                    options.additionalNodes ?? options.customNodes
                ),
                additionalAttributes: options.additionalAttributes,
                // For bodies zapo can't attach contextInfo to (raw $unknowns), the caller
                // sets the disappearing-message expiration itself and turns this off.
                ...(options.disableEphemeralAutoInject && {
                    disableDirectEphemeralAutoInject: true,
                    disableGroupEphemeralAutoInject: true,
                }),
            });
            return {
                key: { remoteJid: jid, fromMe: true, id: result.id },
                message: messageToSend,
            };
        },
        generateMessageTag,
        waUploadToServer: async (source, options = {}) => {
            const media = await zapo.message.upload(source, {
                type: options.mediaType || options.type || 'document',
                mimetype: options.mimetype,
            });
            return {
                mediaUrl: media.url,
                directPath: media.directPath,
                mediaKey: media.mediaKey,
                fileEncSha256: media.fileEncSha256,
                fileSha256: media.fileSha256,
                fileLength: media.fileLength,
                mediaKeyTimestamp: media.mediaKeyTimestamp,
            };
        },
        readMessages: async (keys) => {
            for (const key of keys || []) {
                await zapo.message.sendReceipt(key.remoteJid, key.id, {
                    type: 'read',
                    participant: key.participant,
                });
            }
        },
        sendPresenceUpdate: async (presence, jid) => {
            if (presence === 'available' || presence === 'unavailable')
                return zapo.presence.send(presence);
            if (!jid) throw new TypeError(`jid is required for ${presence} presence`);
            if (presence === 'recording')
                return zapo.presence.sendChatstate(jid, { state: 'composing', media: 'audio' });
            return zapo.presence.sendChatstate(jid, {
                state: presence === 'composing' ? 'composing' : 'paused',
            });
        },
        presenceSubscribe: async (jid) => {
            await zapo.presence.subscribe(jid);
            presenceSubscriptions.add(jid);
        },
        getName: (jid) => names.get(jid) || jid?.split('@')[0] || '',
        /** Stored messages of a chat since `sinceMs`, oldest first (at most the newest `limit`). */
        chatHistory: async (jid, { sinceMs, limit }) => {
            const { messages, contacts } = store.session(sessionId);
            const records = (await messages.listByThread(jid, limit)).filter(
                (r) => r.messageBytes && r.timestampMs >= sinceMs
            );
            const senderOf = (r) => jidNormalizedUser(r.participantJid || r.senderJid);
            const senderNames = new Map();
            for (const sender of new Set(records.map(senderOf))) {
                const contact = sender && (await contacts.getByJid(sender));
                senderNames.set(
                    sender,
                    contact?.displayName || contact?.pushName || names.get(sender) || ''
                );
            }
            return records.reverse().map((r) => ({
                id: r.id,
                fromMe: r.fromMe,
                sender: senderOf(r),
                name: senderNames.get(senderOf(r)),
                timestampMs: r.timestampMs,
                message: unwrapMessage(proto.Message.decode(r.messageBytes)),
            }));
        },
        newsletterMetadata: async (type, key) => {
            if (type !== 'invite' && type !== 'jid')
                throw new TypeError(`Unsupported newsletter metadata type: ${type}`);
            return baileysNewsletterMetadata(
                type === 'invite'
                    ? await zapo.newsletter.fetchByInvite(key)
                    : await zapo.newsletter.fetch(key)
            );
        },
        groupMetadata: async (jid) => baileysGroup(await zapo.group.queryGroupMetadata(jid)),
        groupFetchAllParticipating: async () =>
            Object.fromEntries(
                (await zapo.group.queryAllGroups()).map((group) => [group.jid, baileysGroup(group)])
            ),
        groupLeave: (jid) => zapo.group.leaveGroup([jid]),
        groupInviteCode: (jid) => zapo.group.queryInviteCode(jid),
        groupInviteInfo: async (code) => {
            const info = await zapo.group.queryGroupInviteInfo(code);
            return { ...info, id: info.jid };
        },
        groupAcceptInvite: async (code) => (await zapo.group.joinGroupViaInvite(code)).jid,
        groupRevokeInvite: async (jid) => (await zapo.group.revokeInvite(jid)).code,
        groupParticipantsUpdate: async (jid, participants, action) => {
            const methods = {
                add: 'addParticipants',
                remove: 'removeParticipants',
                promote: 'promoteParticipants',
                demote: 'demoteParticipants',
            };
            const method = methods[action];
            if (!method) throw new TypeError(`Unsupported participant action: ${action}`);
            return baileysParticipantResults(await zapo.group[method](jid, participants));
        },
        groupRequestParticipantsList: (jid) => zapo.group.queryMembershipApprovalRequests(jid),
        groupRequestParticipantsUpdate: async (jid, participants, action) => {
            const method =
                action === 'approve'
                    ? 'approveMembershipRequests'
                    : action === 'reject'
                      ? 'rejectMembershipRequests'
                      : null;
            if (!method) throw new TypeError(`Unsupported request action: ${action}`);
            await zapo.group[method](jid, participants);
            return participants.map((participant) => ({ status: '200', jid: participant }));
        },
        groupSettingUpdate: (jid, setting) => {
            if (setting === 'announcement' || setting === 'not_announcement') {
                return zapo.group.setSetting(jid, 'announcement', setting === 'announcement');
            }
            if (setting === 'locked' || setting === 'unlocked') {
                return zapo.group.setSetting(jid, 'restrict', setting === 'locked');
            }
            throw new TypeError(`Unsupported group setting: ${setting}`);
        },
        groupGetInviteInfo: async (code) => {
            const info = await zapo.group.queryGroupInviteInfo(code);
            return { ...info, id: info.jid };
        },
        profilePictureUrl: async (jid, type = 'preview') =>
            (await zapo.profile.getProfilePicture(jid, type)).url,
        logout: async () => {
            stopped = true;
            await zapo.logout();
        },
        end: async () => {
            stopped = true;
            await zapo.disconnect();
            if (!destroyed) {
                destroyed = true;
                await store.destroy();
            }
        },
        ws: { close: () => facade.end() },
        __zapo: zapo,
    };

    const refreshUser = () => {
        const credentials = zapo.getCredentials();
        facade.authState.creds.registered = Boolean(credentials);
        if (!credentials) return;
        facade.user = {
            id: credentials.meJid,
            lid: credentials.meLid,
            name: credentials.pushName,
        };
    };

    const scheduleReconnect = () => {
        if (!reconnect || stopped || reconnectTask) return;
        reconnectTask = (async () => {
            while (!stopped) {
                const delayMs = Math.min(reconnectMaxMs, reconnectBaseMs * 2 ** reconnectAttempt++);
                await wait(delayMs + Math.floor(Math.random() * Math.min(1_000, delayMs / 4)));
                if (stopped) return;
                try {
                    await zapo.connect();
                    return;
                } catch (error) {
                    ev.emit('connection.update', {
                        connection: 'close',
                        lastDisconnect: { error },
                    });
                }
            }
        })().finally(() => {
            reconnectTask = undefined;
        });
    };

    zapo.on('auth_qr', ({ qr }) => ev.emit('connection.update', { qr }));
    zapo.on('auth_pairing_code', ({ code }) => ev.emit('connection.update', { pairingCode: code }));
    zapo.on('auth_paired', refreshUser);
    zapo.on('message', (event) => {
        const sender = event.key.participant || event.key.remoteJid;
        const pushName = event.pushName?.trim();
        if (sender && pushName && names.get(sender) !== pushName) {
            names.set(sender, pushName);
            // zapo doesn't keep push names of group members; chatHistory needs them after a restart.
            if (sender.endsWith('@lid')) {
                store
                    .session(sessionId)
                    .contacts.upsert({
                        jid: jidNormalizedUser(sender),
                        pushName,
                        lastUpdatedMs: Date.now(),
                    })
                    .catch((err) => console.error('Saving push name failed:', err.message));
            }
        }
        // Votes come again, decrypted, as `message_addon` with the same id; letting the
        // encrypted copy through makes the pipeline drop the readable one as a duplicate.
        if (unwrapMessage(event.message || {}).pollUpdateMessage) return;
        ev.emit('messages.upsert', { messages: [baileysMessage(event)], type: 'notify' });
    });
    zapo.on('message_protocol', (event) => {
        if (event.protocolMessage?.type !== 0) return;
        ev.emit('messages.update', [
            {
                key: event.protocolMessage.key || event.key,
                update: {
                    status: 'deleted',
                    message: { protocolMessage: event.protocolMessage },
                },
            },
        ]);
    });
    zapo.on('message_addon', (event) => {
        const key = event.key;
        const sender = key.participant || key.remoteJid;
        const updateKey = { ...key, id: event.targetMessageId };
        if (event.kind === 'poll_vote') {
            // Synthetic upsert so serialize -> handleSpecialMessages sees pollUpdateMessage.
            const vote = {
                pollCreationMessageKey: {
                    remoteJid: key.remoteJid,
                    id: event.targetMessageId,
                    fromMe: false,
                    participant: sender,
                },
                vote: event.decrypted.pollVote || {},
                selectedOptionNames: [...(event.decrypted.selectedOptionNames || [])],
            };
            ev.emit('messages.update', [{ key: updateKey, update: { message: { ...event.raw } } }]);
            ev.emit('messages.upsert', {
                messages: [
                    {
                        key,
                        messageTimestamp: Math.floor(Date.now() / 1000),
                        pushName: names.get(sender),
                        broadcast: key.isBroadcast,
                        participant: key.participant,
                        message: { pollUpdateMessage: vote },
                    },
                ],
                type: 'notify',
            });
            return;
        }
        if (event.kind === 'reaction') {
            const reaction = event.decrypted.reaction;
            ev.emit('messages.upsert', {
                messages: [
                    {
                        key,
                        messageTimestamp: Math.floor(Date.now() / 1000),
                        pushName: names.get(sender),
                        broadcast: key.isBroadcast,
                        participant: key.participant,
                        message: {
                            reactionMessage: {
                                ...reaction,
                                key: { remoteJid: key.remoteJid, id: event.targetMessageId },
                            },
                        },
                    },
                ],
                type: 'notify',
            });
            return;
        }
        if (
            ['message_edit', 'event_edit', 'poll_edit', 'poll_add_option'].includes(event.kind) &&
            event.decrypted.message
        ) {
            ev.emit('messages.update', [{ key, update: { message: event.decrypted.message } }]);
            return;
        }
        ev.emit('messages.update', [{ key: updateKey, update: { message: event.raw } }]);
    });
    zapo.on('group', (event) => {
        if (['add', 'remove', 'promote', 'demote'].includes(event.action)) {
            ev.emit('group-participants.update', {
                id: event.groupJid,
                author: event.authorJid,
                participants: (event.participants || [])
                    .map((participant) => participant.jid)
                    .filter(Boolean),
                action: event.action,
            });
        } else if (event.groupJid) {
            ev.emit('groups.update', [
                {
                    id: event.groupJid,
                    subject: event.subject,
                    announce: event.action === 'announce' ? event.enabled : undefined,
                    restrict: event.action === 'restrict' ? event.enabled : undefined,
                },
            ]);
        }
    });
    zapo.on('connection', (event) => {
        if (event.status === 'open') {
            reconnectAttempt = 0;
            refreshUser();
            for (const jid of presenceSubscriptions) void zapo.presence.subscribe(jid);
            ev.emit('connection.update', { connection: 'open', isNewLogin: event.isNewLogin });
            return;
        }
        const error = disconnectError(event);
        ev.emit('connection.update', { connection: 'close', lastDisconnect: { error } });
        if (!event.isLogout && event.reason !== 'client_disconnected') scheduleReconnect();
    });

    attachGroupStatusCompat(facade);
    attachListMessageCompat(facade);
    attachGroupMetadataPatch(facade);
    installChatThemeHelper(facade);
    return facade;
};

/**
 * Link-code login: once the server is ready for pairing, ask for a code for
 * `phoneNumber`. The code reaches listeners via the `auth_pairing_code` event
 * (re-emitted as `connection.update { pairingCode }`). One request per client.
 */
export const requestPairingCodeWhenNeeded = (zapo, phoneNumber) => {
    let requested = false;
    const request = async () => {
        if (requested || zapo.getState().registered) return;
        requested = true;
        try {
            await zapo.auth.requestPairingCode(phoneNumber);
        } catch (err) {
            requested = false;
            zapo.emit?.('auth_pairing_error', err);
        }
    };
    zapo.on('auth_pairing_required', request);
    zapo.on('auth_qr', request);
};

export const createZapoAdapter = async ({
    storePath = 'data/zapo-auth.sqlite',
    sessionId = 'default',
    reconnect = true,
    reconnectBaseMs = 1_000,
    reconnectMaxMs = 30_000,
    pairingNumber,
    playCall = false,
} = {}) => {
    if (!sessionId || typeof sessionId !== 'string')
        throw new TypeError('sessionId must be a stable non-empty string');
    if (storePath !== ':memory:')
        await mkdir(path.dirname(path.resolve(storePath)), { recursive: true });

    const plugins = [zapoGroupThemePlugin()];
    if (playCall) {
        const { voipPlugin } = await import('@zapo-js/voip');
        // RED disables voice DTX, which can suppress sustained tones in file playback.
        plugins.push(voipPlugin({ mlowRed: true }));
    }

    const sqlite = createSqliteStore({
        path: storePath,
        pragmas: { journal_mode: 'WAL', synchronous: 'NORMAL' },
    });
    const store = createStore({
        backends: { sqlite },
        providers: PROVIDERS,
        cacheProviders: CACHE_PROVIDERS,
    });
    const { createMediaProcessor } = await import('@zapo-js/media-utils');
    const zapo = new WaClient(
        {
            store,
            sessionId,
            markOnlineOnConnect: true,
            recoverFromClientTooOld: true,
            history: { enabled: false },
            addons: { autoDecrypt: true, persistAllSecrets: true },
            media: { processor: createMediaProcessor() },
            plugins,
        },
        createNoopLogger()
    );
    const client = createZapoFacade({
        zapo,
        store,
        sessionId,
        reconnect,
        reconnectBaseMs,
        reconnectMaxMs,
    });
    if (playCall) client.callPlayback = createCallPlayback(zapo);

    if (pairingNumber) {
        zapo.on('auth_pairing_error', (pairingError) =>
            client.ev.emit('connection.update', { pairingError })
        );
        requestPairingCodeWhenNeeded(zapo, pairingNumber);
    }

    return {
        client,
        connect: client.connect,
        saveCreds: async () => {},
        storePath,
        sessionId,
        transport: 'zapo',
        close: client.end,
        zapo,
    };
};

export default createZapoAdapter;
