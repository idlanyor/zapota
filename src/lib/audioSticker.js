import { createHash, randomBytes } from 'node:crypto';
import { proto } from 'zapo-js';

// zapo-js 1.12's proto doesn't know these fields yet, so they ride along as
// raw bytes in `$unknowns`, which every zapo proto encoder writes verbatim.
const TAG_STICKER_AUDIO = (26 << 3) | 2; // StickerMessage.audioMessage
const TAG_AUDIO_STICKER = (134 << 3) | 2; // Message.audioStickerMessage (FutureProofMessage)

const varint = (n) => {
    const out = [];
    while (n > 127) {
        out.push((n & 127) | 128);
        n >>>= 7;
    }
    out.push(n);
    return out;
};

export const lengthDelimited = (tag, bytes) =>
    Buffer.concat([Buffer.from([...varint(tag), ...varint(bytes.length)]), Buffer.from(bytes)]);

export const buildAudioStickerMessage = (stickerMessage, audioMessage) => {
    const audioBytes = proto.Message.AudioMessage.encode(audioMessage).finish();
    const sticker = {
        ...stickerMessage,
        $unknowns: [lengthDelimited(TAG_STICKER_AUDIO, audioBytes)],
    };
    const futureProof = proto.Message.FutureProofMessage.encode({
        message: { stickerMessage: sticker },
    }).finish();
    return {
        messageContextInfo: { messageSecret: randomBytes(32) },
        $unknowns: [lengthDelimited(TAG_AUDIO_STICKER, futureProof)],
    };
};

// ---------------------------------------------------------------------------
// Channels (@newsletter). Channel posts are not end-to-end encrypted: media is
// uploaded in plaintext to /newsletter/* paths and the message goes out as a
// <plaintext> stanza. zapo's newsletter path can't build an audio sticker, so
// the upload + stanza are done here through zapo.lowlevel.

const NEWSLETTER_UPLOAD_PATHS = {
    sticker: '/newsletter/newsletter-sticker',
    audio: '/newsletter/newsletter-audio',
    ptt: '/newsletter/newsletter-ptt',
};

const b64url = (buf) =>
    Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');

export const fetchMediaConn = async (zapo) => {
    const res = await zapo.lowlevel.query({
        tag: 'iq',
        attrs: { type: 'set', to: 's.whatsapp.net', xmlns: 'w:m' },
        content: [{ tag: 'media_conn', attrs: {} }],
    });
    const conn = (Array.isArray(res.content) ? res.content : []).find(
        (n) => n.tag === 'media_conn'
    );
    if (!conn?.attrs?.auth) throw new Error('media_conn response missing auth');
    const hosts = (Array.isArray(conn.content) ? conn.content : [])
        .filter((n) => n.tag === 'host' && n.attrs?.hostname)
        .map((n) => ({ hostname: n.attrs.hostname, fallback: n.attrs.type === 'fallback' }));
    if (!hosts.length) throw new Error('media_conn response has no hosts');
    return { auth: conn.attrs.auth, host: (hosts.find((h) => !h.fallback) || hosts[0]).hostname };
};

export const uploadNewsletterMedia = async (mediaConn, buffer, kind, mimetype) => {
    const fileSha256 = createHash('sha256').update(buffer).digest();
    const token = b64url(fileSha256);
    const url =
        `https://${mediaConn.host}${NEWSLETTER_UPLOAD_PATHS[kind]}/${token}` +
        `?auth=${encodeURIComponent(mediaConn.auth)}&token=${encodeURIComponent(token)}`;
    const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': mimetype, Origin: 'https://web.whatsapp.com' },
        body: buffer,
    });
    const body = await res.text();
    if (!res.ok) throw new Error(`newsletter ${kind} upload failed: ${res.status} ${body}`);
    const json = JSON.parse(body);
    if (!json.url || !json.direct_path) throw new Error(`newsletter ${kind} upload: bad response`);
    return {
        media: {
            url: json.url,
            directPath: json.direct_path,
            fileSha256,
            fileLength: buffer.length,
            mimetype,
        },
        handle: json.handle,
    };
};

/**
 * Post an audio sticker to a channel the bot administers.
 * `sticker` / `audio` are the non-media fields (width/height/isAnimated,
 * seconds/waveform/ptt); media fields come from the plaintext uploads.
 */
export const sendAudioStickerToChannel = async (
    zapo,
    channelJid,
    { stickerBuffer, audioBuffer, sticker = {}, audio = {} }
) => {
    const conn = await fetchMediaConn(zapo);
    const [s, a] = await Promise.all([
        uploadNewsletterMedia(conn, stickerBuffer, 'sticker', 'image/webp'),
        uploadNewsletterMedia(conn, audioBuffer, 'audio', 'audio/ogg; codecs=opus'),
    ]);
    const message = buildAudioStickerMessage({ ...sticker, ...s.media }, { ...audio, ...a.media });
    const id = randomBytes(8).toString('hex').toUpperCase();
    await zapo.lowlevel.sendNode({
        tag: 'message',
        attrs: { to: channelJid, id, type: 'media', ...(s.handle && { media_id: s.handle }) },
        content: [
            {
                tag: 'plaintext',
                attrs: { mediatype: 'sticker' },
                content: proto.Message.encode(message).finish(),
            },
        ],
    });
    return { id };
};
