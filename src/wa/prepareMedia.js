import { readFile } from 'node:fs/promises';
import { buffer as readStream } from 'node:stream/consumers';
import sharp from 'sharp';

const loadMedia = async (media) => {
    if (Buffer.isBuffer(media) || media instanceof Uint8Array) return Buffer.from(media);
    const source = media?.stream ?? media?.url ?? media;
    if (source?.[Symbol.asyncIterator]) return readStream(source);
    if (typeof source !== 'string')
        throw new TypeError('Media must be bytes, a stream, a path or { url }');
    if (!/^https?:\/\//i.test(source)) return readFile(source);
    const response = await fetch(source);
    if (!response.ok) throw new Error(`Media download failed: HTTP ${response.status}`);
    return Buffer.from(await response.arrayBuffer());
};

/**
 * Builds `{ imageMessage }` ready to embed in a header/link preview, like
 * Baileys' `prepareWAMessageMedia({ image }, { upload })`.
 *
 * On zapo it must NOT go through Baileys: Baileys encrypts the file itself and
 * hands the ciphertext to `waUploadToServer`, which zapo encrypts a second time
 * while Baileys keeps its own mediaKey - phones then fail to download it.
 */
export const prepareImageMedia = async (sock, image, { mediaType = 'image' } = {}) => {
    const zapo = sock?.__zapo;
    if (!zapo) {
        const { prepareWAMessageMedia } = await import('baileys');
        return prepareWAMessageMedia(
            { image },
            {
                upload: sock.waUploadToServer,
                ...(mediaType !== 'image' && { mediaTypeOverride: mediaType }),
            }
        );
    }

    const input = await loadMedia(image);
    const jpeg = await sharp(input).rotate().jpeg({ quality: 90 }).toBuffer();
    const [meta, jpegThumbnail, uploaded] = await Promise.all([
        sharp(jpeg).metadata(),
        sharp(jpeg).resize(32).jpeg({ quality: 50 }).toBuffer(),
        zapo.message.upload(jpeg, { type: mediaType, mimetype: 'image/jpeg' }),
    ]);

    return {
        imageMessage: {
            url: uploaded.url,
            directPath: uploaded.directPath,
            mediaKey: uploaded.mediaKey,
            fileSha256: uploaded.fileSha256,
            fileEncSha256: uploaded.fileEncSha256,
            fileLength: uploaded.fileLength,
            mediaKeyTimestamp: uploaded.mediaKeyTimestamp,
            mimetype: 'image/jpeg',
            width: meta.width,
            height: meta.height,
            jpegThumbnail,
        },
    };
};

let mediaProcessorPromise;

export const prepareZapoGroupStatusMedia = async (sock, type, content) => {
    const { [type]: source, ...fields } = content;
    if (type === 'image') {
        const { imageMessage } = await prepareImageMedia(sock, source);
        return { imageMessage: { ...fields, ...imageMessage } };
    }

    mediaProcessorPromise ??= import('@zapo-js/media-utils').then(({ createMediaProcessor }) =>
        createMediaProcessor()
    );
    const processor = await mediaProcessorPromise;
    const input = await loadMedia(source);
    const isVideo = type === 'video';
    const mimetype =
        content.mimetype ||
        (await processor.detectMimetype(input)) ||
        (isVideo ? 'video/mp4' : 'audio/ogg; codecs=opus');
    const uploadType = isVideo && content.gifPlayback ? 'gif' : content.ptt ? 'ptt' : type;
    const [upload, probe, thumbnail, waveform] = await Promise.all([
        sock.__zapo.message.upload(input, { type: uploadType, mimetype }),
        content.seconds !== undefined && (!isVideo || (content.width && content.height))
            ? null
            : processor.probeMedia(input),
        isVideo && !content.jpegThumbnail ? processor.generateVideoThumbnail(input, 160) : null,
        !isVideo && content.ptt && !content.waveform ? processor.computeWaveform(input) : null,
    ]);
    const duration = probe?.durationSeconds ?? waveform?.durationSeconds;
    const message = {
        ...fields,
        ...upload,
        mimetype,
        seconds: content.seconds ?? (duration === undefined ? undefined : Math.floor(duration)),
        ...(isVideo
            ? {
                  width: content.width ?? probe?.width ?? thumbnail?.width,
                  height: content.height ?? probe?.height ?? thumbnail?.height,
                  jpegThumbnail: content.jpegThumbnail ?? thumbnail?.jpegThumbnail,
              }
            : { waveform: content.waveform ?? waveform?.waveform }),
    };
    return { [`${type}Message`]: message };
};
