import crypto from 'node:crypto';
import { prepareZapoGroupStatusMedia } from '../wa/prepareMedia.js';

let baileysStatusPromise;
const getBaileysStatusFns = async () => {
    baileysStatusPromise ??= import('baileys');
    const { generateWAMessageContent, generateWAMessageFromContent } = await baileysStatusPromise;
    return { generateWAMessageContent, generateWAMessageFromContent };
};

const MEDIA_KEYS = ['image', 'video', 'audio', 'document', 'sticker'];

const hasMediaKey = (content) =>
    MEDIA_KEYS.some((key) => Object.prototype.hasOwnProperty.call(content, key));

const buildMessageContent = async (sock, content = {}) => {
    if (content?.message) {
        return content.message;
    }

    const normalized = { ...content };
    const generationOptions = {
        upload: sock.waUploadToServer,
    };

    if (normalized.image || normalized.video) {
        if (normalized.text && !normalized.caption) {
            normalized.caption = normalized.text;
        }
        delete normalized.text;
        delete normalized.font;
        delete normalized.backgroundColor;
        delete normalized.waveform;
        delete normalized.ptt;
    }

    if (normalized.audio) {
        delete normalized.text;
        delete normalized.caption;
        delete normalized.font;

        if (typeof normalized.ptt !== 'boolean') {
            normalized.ptt = true;
        }

        // Let Baileys v7 generate a compatible waveform itself.
        delete normalized.waveform;
    }

    if (typeof normalized.backgroundColor !== 'undefined') {
        generationOptions.backgroundColor = normalized.backgroundColor;
        delete normalized.backgroundColor;
    }

    if (typeof normalized.font !== 'undefined') {
        generationOptions.font = normalized.font;
        delete normalized.font;
    }

    if (!('text' in normalized) && !hasMediaKey(normalized)) {
        throw new Error(
            `Unsupported group status payload: ${Object.keys(normalized).join(', ') || 'empty payload'}`
        );
    }

    // Baileys prepares its own ciphertext before calling upload. Zapo's uploader
    // expects plaintext and returns the key that matches the encrypted CDN file.
    const statusMedia = ['image', 'video', 'audio'].find((key) => normalized[key]);
    if (sock.__zapo && statusMedia)
        return prepareZapoGroupStatusMedia(sock, statusMedia, normalized);

    const { generateWAMessageContent } = await getBaileysStatusFns();
    return await generateWAMessageContent(normalized, generationOptions);
};

const relayGroupStatus = async (sock, groupJid, content, options = {}) => {
    if (!/^\d[\d-]*@g\.us$/.test(groupJid || '')) {
        throw new TypeError('Status grup hanya dapat dikirim ke JID grup WhatsApp.');
    }
    const builtContent = await buildMessageContent(sock, content);
    const statusContent = { ...builtContent };
    // A conversation string has no ContextInfo slot. Status text needs the
    // extended-text shape so the group-status flag survives protobuf encoding.
    if (typeof statusContent.conversation === 'string') {
        statusContent.extendedTextMessage = {
            text: statusContent.conversation,
            ...statusContent.extendedTextMessage,
        };
        delete statusContent.conversation;
    }
    const statusType = ['extendedTextMessage', 'imageMessage', 'videoMessage', 'audioMessage'].find(
        (key) => statusContent[key]
    );
    if (!statusType) throw new TypeError('Status grup mendukung teks, gambar, video, atau audio.');
    statusContent[statusType] = {
        ...statusContent[statusType],
        contextInfo: { ...statusContent[statusType].contextInfo, isGroupStatus: true },
    };
    const messageSecret = crypto.randomBytes(32);

    const { generateWAMessageFromContent } = await getBaileysStatusFns();
    const msg = generateWAMessageFromContent(
        groupJid,
        {
            messageContextInfo: { messageSecret },
            groupStatusMessageV2: {
                message: {
                    ...statusContent,
                    messageContextInfo: {
                        ...(statusContent.messageContextInfo || {}),
                        messageSecret,
                    },
                },
            },
        },
        {
            userJid: sock.user?.id,
            messageId: options.messageId,
        }
    );

    const relayOptions = { ...options };
    delete relayOptions.messageId;
    // The installed Baileys/Zapo versions do not infer this routing marker
    // from groupStatusMessageV2. Preserve caller nodes but send only one meta.
    // Reference: https://github.com/WhiskeySockets/Baileys/issues/2903
    const nodes = options.additionalNodes ?? options.customNodes ?? [];
    const metas = nodes.filter((node) => node.tag === 'meta');
    const metaContent = metas.flatMap((node) => (Array.isArray(node.content) ? node.content : []));
    relayOptions.additionalNodes = [
        ...nodes.filter((node) => node.tag !== 'meta'),
        {
            tag: 'meta',
            attrs: {
                ...Object.assign({}, ...metas.map((node) => node.attrs)),
                is_group_status: 'true',
                origin: 'group_status',
            },
            ...(metaContent.length ? { content: metaContent } : {}),
        },
    ];
    delete relayOptions.customNodes;

    return await sock.relayMessage(groupJid, msg.message, {
        messageId: msg.key.id,
        ...relayOptions,
    });
};

export const attachGroupStatusCompat = (sock) => {
    if (!sock || sock.__groupStatusCompatAttached) {
        return sock;
    }

    const originalSendMessage = sock.sendMessage.bind(sock);

    const sendGroupStatus = async (groupJid, content, options = {}) => {
        return relayGroupStatus(sock, groupJid, content, options);
    };

    sock.giftedStatus = {
        sendGroupStatus,
    };

    sock.sendGroupStatus = sendGroupStatus;

    sock.sendMessage = async (jid, content, options = {}) => {
        if (content && typeof content === 'object' && content.groupStatusMessage) {
            return sendGroupStatus(jid, content.groupStatusMessage, options);
        }

        return originalSendMessage(jid, content, options);
    };

    sock.__groupStatusCompatAttached = true;
    return sock;
};
