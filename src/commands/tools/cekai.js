import axios from 'axios';
import { downloadMediaBuffer } from '../../wa/helpers.js';
import { settings } from '../../config/settings.js';
import logger from '../../utils/logger.js';
import { createAiCheckService, MAX_FILE_SIZE } from '../../lib/metaAiCheck.js';

const aiCheck = createAiCheckService({ httpClient: axios, logger });

const MEDIA_TYPES = {
    imageMessage: 'image',
    videoMessage: 'video',
    audioMessage: 'audio',
    stickerMessage: 'sticker',
    documentMessage: 'document',
};

const EXT_BY_MIME = {
    'image/jpeg': 'jpg',
    'image/png': 'png',
    'image/gif': 'gif',
    'image/webp': 'webp',
    'video/mp4': 'mp4',
    'video/quicktime': 'mov',
    'video/webm': 'webm',
    'audio/mpeg': 'mp3',
    'audio/mp4': 'm4a',
    'audio/aac': 'aac',
    'audio/ogg': 'ogg',
    'audio/wav': 'wav',
    'audio/x-wav': 'wav',
    'audio/flac': 'flac',
};

const TITLES = {
    AI_SIGNALS_FOUND: '🤖 *Sinyal AI ditemukan*',
    UNVERIFIED_AI_SIGNALS_ONLY: '⚠️ *Ada sinyal AI, tapi sumbernya belum terverifikasi*',
    NO_AI_SIGNALS_FOUND: '🔍 *Tidak ada sinyal AI yang ditemukan*',
};

const STATUS = { FOUND: 'ditemukan', NOT_FOUND: 'tidak ada', UNAVAILABLE: 'tidak bisa dicek' };
const IPTC = {
    AI_CREATED: 'dibuat dengan AI',
    AI_EDITED: 'diedit dengan AI',
    CAPTURED: 'hasil kamera/perekam',
};

const isUrl = (value) => /^https?:\/\/\S+$/i.test(value);

const usage = () =>
    [
        '*Cek sinyal AI (Meta)*',
        '',
        `• Reply foto/video/audio dengan ${settings.prefix}cekai`,
        `• ${settings.prefix}cekai <link postingan Instagram/Facebook/Threads>`,
        `• ${settings.prefix}cekai <teks minimal 300 kata>, atau reply teksnya`,
        '',
        'Untuk foto/video, kirim sebagai *dokumen* supaya metadatanya tidak dihapus WhatsApp.',
    ].join('\n');

const signalLine = (label, signal) => {
    if (!signal) return null;
    const detail = signal.system_name ? ` (${signal.system_name})` : '';
    return `• ${label}: ${STATUS[signal.status] || signal.status || '-'}${detail}`;
};

const formatResult = (data, compressed) => {
    const { c2pa, iptc, invisibleWatermark, audio, textWatermark } = data.signals;
    const providers = [
        ...new Set((c2pa?.attributions || []).map((a) => a.provider_name).filter(Boolean)),
    ];
    const lines = [
        c2pa && signalLine('C2PA', { status: c2pa.status, system_name: providers.join(', ') }),
        signalLine('Watermark Meta', invisibleWatermark),
        iptc &&
            `• Metadata IPTC: ${IPTC[iptc.classification] || STATUS[iptc.metadata_status] || '-'}`,
        signalLine('Kecocokan audio', audio),
        signalLine('Watermark teks', textWatermark),
    ].filter(Boolean);

    const notes = [];
    if (!data.aiSignalsFound) notes.push('_Ini bukan bukti bahwa konten dibuat tanpa AI._');
    if (compressed) {
        notes.push('_WhatsApp menghapus metadata media. Kirim sebagai dokumen agar lebih akurat._');
    }
    return [TITLES[data.assessment] || data.assessment, '', ...lines, '', ...notes]
        .join('\n')
        .trim();
};

const findMedia = (m) => {
    if (MEDIA_TYPES[m.mtype]) return { msg: m.msg, type: MEDIA_TYPES[m.mtype] };
    if (MEDIA_TYPES[m.quoted?.mtype]) return { msg: m.quoted, type: MEDIA_TYPES[m.quoted.mtype] };
    return null;
};

export default {
    name: 'cekai',
    aliases: ['aicheck', 'aidetect'],
    description: 'Cek sinyal AI pada foto, video, audio, teks, atau postingan Meta',
    category: 'Tools',
    execute: async (sock, m, args, text) => {
        const input = (text || '').trim();
        const media = input ? null : findMedia(m);
        const content = input || (media ? '' : (m.quoted?.text || '').trim());
        if (!media && !content) return m.reply(usage());

        await m.react('⏳');
        try {
            let data;
            if (media) {
                if (Number(media.msg.fileLength || 0) > MAX_FILE_SIZE) {
                    throw new Error('Ukuran file maksimal 100 MB.');
                }
                const mime = (media.msg.mimetype || '').split(';')[0].trim().toLowerCase();
                const ext = EXT_BY_MIME[mime];
                if (!ext) throw new Error(`Format ${mime || 'file'} tidak didukung.`);
                const buffer = await downloadMediaBuffer(media.msg, media.type, sock);
                data = await aiCheck.checkFile({
                    originalname: `media.${ext}`,
                    size: buffer.length,
                    buffer,
                });
            } else if (isUrl(content)) {
                data = await aiCheck.checkUrl(content);
            } else {
                data = await aiCheck.checkText(content);
            }
            await m.reply(formatResult(data, media?.type === 'image' || media?.type === 'video'));
            await m.react('✅');
        } catch (error) {
            logger.error(error, 'CEKAI');
            await m.react('❌');
            await m.reply(`Gagal cek AI: ${error.message}`);
        }
    },
};
