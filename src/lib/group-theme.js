/*Theme Group Helper
Author : RenTakamori
Referensi by Elaina Baileys

Tanpa merubah baileys ori, ini sebagai Helper library tambahan agar tidak perlu ganti baileys
jangan hapus watermark ini yah sayang

yang hapus gay
*/

// Adapted for Kanata from the helper supplied by the user.
import { createCipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    downloadContentFromMessage,
    encodeSignedDeviceIdentity,
    generateMessageIDV2,
    isHostedLidUser,
    isHostedPnUser,
    jidDecode,
    jidNormalizedUser,
    proto,
    writeRandomPadMax16,
} from 'baileys';
import sharp from 'sharp';

export const COLOR_PRESETS = Object.freeze({
    pink: 'ff69b4',
    biru: '1e90ff',
    ungu: '9b59b6',
    hitam: '121212',
    hijau: '2ecc71',
    merah: 'e74c3c',
    kuning: 'f1c40f',
    oren: 'e67e22',
    putih: 'f5f6fa',
});
export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const THEME_ACK_TIMEOUT_MS = 20_000;
export const CHAT_THEME_PROTOCOL_TYPE = 34;
const THEME_FAMILIES = {
    default: 'Default',
    'whatsapp-green': 'WhatsApp-Green',
    'pearl-indigo': 'Pearl-Indigo',
    'tyrian-purple': 'Tyrian-Purple',
    'sunset-orange': 'Sunset-Orange',
    'merino-teal': 'Merino-Teal',
    'royal-blue': 'Royal-Blue',
    'dark-cerulean': 'Dark-Cerulean',
    'charcoal-green': 'Charcoal-Green',
    'persian-plum': 'Persian-Plum',
    'dune-mono': 'Dune-Mono',
    'default-blue': 'Default-Blue',
    'default-mono': 'Default-Mono',
    'sky-blue': 'Sky-Blue',
    brown: 'Brown',
    cream: 'Cream',
    emerald: 'Emerald',
    lemon: 'Lemon',
    lime: 'Lime',
    pink: 'Pink',
    red: 'Red',
    'sunrise-orange': 'Sunrise-Orange',
    'warm-yellow': 'Warm-Yellow',
};
const schemes = { ...THEME_FAMILIES };
for (const [alias, id] of Object.entries(THEME_FAMILIES)) {
    if (alias !== 'default') schemes[`${alias}-tonal`] = `${id}@Tonal`;
    if (['default-blue', 'default-mono', 'sky-blue', 'pearl-indigo'].includes(alias))
        schemes[`${alias}-minimal`] = `${id}@Minimal`;
}
export const CHAT_THEME_PRESETS = Object.freeze(schemes);
export const CHAT_BUBBLE_PRESETS = CHAT_THEME_PRESETS;
const WALLPAPER_HKDF_INFO = 'WhatsApp Chat Wallpaper Keys';

export class ThemeError extends Error {
    constructor(code, message) {
        super(message);
        this.name = 'ThemeError';
        this.code = code;
    }
}

export function resolveThemeScheme(value) {
    if (typeof value === 'string') {
        const alias = value
            .trim()
            .toLowerCase()
            .replace(/[\s_@]+/g, '-');
        if (Object.hasOwn(CHAT_THEME_PRESETS, alias)) return CHAT_THEME_PRESETS[alias];
    }
    throw new ThemeError(
        'INPUT',
        'Preset tema/bubble tidak dikenali. Lihat daftar dengan .tema list.'
    );
}

export function getChatThemeExamples() {
    return {
        themes: CHAT_THEME_PRESETS,
        bubbles: CHAT_BUBBLE_PRESETS,
        usage: [
            "conn.setThemeGroup(jid, { theme: 'pink' })",
            "conn.setThemeGroup(jid, { bubble: 'royal-blue' })",
            "conn.setThemeGroup(jid, { theme: 'pink', bubble: 'royal-blue' })",
            "conn.setThemeGroup(jid, { wallpaper: imageBuffer, bubble: 'pink-tonal' })",
            'conn.setThemeGroup(jid, { reset: true })',
        ],
    };
}

// Retain theme fields unknown to the installed Baileys Message schema.
export class ProtoWriter {
    constructor(parent = null) {
        this.parent = parent;
        this.chunks = [];
    }
    static create() {
        return new ProtoWriter();
    }
    _push(buffer) {
        this.chunks.push(Buffer.from(buffer));
        return this;
    }
    _varint(value) {
        let n = BigInt.asUintN(64, BigInt(value));
        const bytes = [];
        while (n > 127n) {
            bytes.push(Number(n & 127n) | 128);
            n >>= 7n;
        }
        bytes.push(Number(n));
        return Buffer.from(bytes);
    }
    uint32(value) {
        return this._push(this._varint(value >>> 0));
    }
    int32(value) {
        return this._push(this._varint(Math.trunc(value)));
    }
    int64(value) {
        return this._push(this._varint(typeof value === 'bigint' ? value : Math.trunc(value)));
    }
    bool(value) {
        return this.uint32(value ? 1 : 0);
    }
    fixed32(value) {
        const b = Buffer.alloc(4);
        b.writeUInt32LE(value >>> 0);
        return this._push(b);
    }
    float(value) {
        const b = Buffer.alloc(4);
        b.writeFloatLE(value);
        return this._push(b);
    }
    bytes(value) {
        const b = Buffer.from(value);
        return this._push(this._varint(b.length))._push(b);
    }
    string(value) {
        return this.bytes(Buffer.from(String(value), 'utf8'));
    }
    fork() {
        return new ProtoWriter(this);
    }
    ldelim() {
        if (!this.parent) throw new Error('Writer has no parent');
        return this.parent.bytes(this.finish());
    }
    finish() {
        return Buffer.concat(this.chunks);
    }
}

export function parseTheme(input, image = false) {
    const text = String(input || '').trim();
    const combination = /^(?:(.*?)\s+)?(?:bubble|bubel)\s+(.+)$/i.exec(text);
    if (combination) {
        const bubble = resolveThemeScheme(combination[2]);
        if (!combination[1]) return { mode: 'bubble', bubble, label: `Bubble ${bubble}` };
        const theme = parseTheme(combination[1], image);
        if (['reset', 'help', 'list', 'bubble'].includes(theme.mode) || theme.bubble)
            throw new ThemeError('INPUT', 'Gabungkan satu tema atau wallpaper dengan satu bubble.');
        return { ...theme, bubble, label: `${theme.label} + bubble ${bubble}` };
    }
    const value = text.toLowerCase();
    if (/^(reset|hapus|clear|limpar|default)$/.test(value))
        return { mode: 'reset', label: 'Reset ke tema bawaan' };
    if (/^(list|daftar|example|examples|contoh)$/.test(value)) return { mode: 'list' };
    const named = /^(?:preset|theme|tema)\s+(.+)$/i.exec(text);
    if (named) {
        const scheme = resolveThemeScheme(named[1]);
        return { mode: 'preset', scheme, label: `Tema ${scheme}` };
    }
    const hex = Object.hasOwn(COLOR_PRESETS, value)
        ? COLOR_PRESETS[value]
        : /^#?[0-9a-f]{6}$/.test(value)
          ? value.replace('#', '')
          : null;
    if (hex) return { mode: 'color', hex, label: `Warna #${hex.toUpperCase()}` };
    if (Object.hasOwn(CHAT_THEME_PRESETS, value.replace(/[\s_@]+/g, '-'))) {
        const scheme = resolveThemeScheme(text);
        return { mode: 'preset', scheme, label: `Tema ${scheme}` };
    }
    if ((!value && image) || /^(foto|photo|gambar|image|wallpaper)$/.test(value)) {
        if (!image)
            throw new ThemeError(
                'IMAGE',
                'Reply foto/GIF/video atau kirim media dengan caption .tema untuk memasang wallpaper.'
            );
        return { mode: 'wallpaper', label: 'Wallpaper custom' };
    }
    if (/^https?:\/\/\S+$/i.test(text)) {
        try {
            new URL(text);
        } catch {
            throw new ThemeError('INPUT', 'URL wallpaper tidak valid.');
        }
        return { mode: 'wallpaper', url: text, label: 'Wallpaper dari URL' };
    }
    if (!value || /^(help|menu|bantuan)$/.test(value)) return { mode: 'help' };
    throw new ThemeError(
        'INPUT',
        'Format tidak dikenali. Gunakan warna, preset, bubble, reply media, URL, atau .tema reset.'
    );
}

function themeObject(value, name) {
    if (!value || typeof value !== 'object' || Array.isArray(value) || value instanceof Uint8Array)
        throw new ThemeError('INPUT', `${name} harus berupa objek.`);
    return value;
}
function themeBoolean(value, fallback = false) {
    if (value == null) return fallback;
    if (typeof value !== 'boolean')
        throw new ThemeError('INPUT', 'Pengaturan boolean tema tidak valid.');
    return value;
}
function themeArgb(value, fallback) {
    if (value == null) return fallback;
    if (
        typeof value === 'number' &&
        Number.isInteger(value) &&
        value >= -0x80000000 &&
        value <= 0xffffffff
    )
        return value >>> 0;
    if (typeof value !== 'string' || !/^#?(?:[\da-f]{6}|[\da-f]{8})$/i.test(value))
        throw new ThemeError('INPUT', 'Warna harus berupa hex 6/8 digit atau angka ARGB 32 bit.');
    const hex = value.replace('#', '');
    return (
        (hex.length === 6 ? 0xff000000 | Number.parseInt(hex, 16) : Number.parseInt(hex, 16)) >>> 0
    );
}
function themeDim(value, fallback = 0) {
    if (value == null) return fallback;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1)
        throw new ThemeError('INPUT', 'dimLevel wallpaper harus antara 0 dan 1.');
    return value;
}
function themeMediaBytes(value) {
    const bytes = typeof value === 'string' ? Buffer.from(value, 'base64') : value;
    if (
        !(bytes instanceof Uint8Array) ||
        bytes.length !== 32 ||
        (typeof value === 'string' &&
            bytes.toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, ''))
    )
        throw new ThemeError(
            'UPLOAD',
            'Data wallpaper tidak lengkap: kunci dan hash harus 32 byte atau Base64 yang valid.'
        );
    return Buffer.from(bytes);
}

function themeUpdates(content) {
    let input;
    if (typeof content === 'string') {
        const value = content.trim();
        if (/^(reset|clear|hapus|default)$/i.test(value)) input = { reset: true };
        else if (Object.hasOwn(COLOR_PRESETS, value.toLowerCase()) || /^#?[\da-f]{6}$/i.test(value))
            input = { color: value };
        else if (Object.hasOwn(CHAT_THEME_PRESETS, value.toLowerCase().replace(/[\s_@]+/g, '-')))
            input = { theme: value };
        else input = { wallpaper: content };
    } else if (content instanceof Uint8Array || content instanceof URL)
        input = { wallpaper: content };
    else input = { ...themeObject(content, 'Tema') };
    if (input.reset != null) themeBoolean(input.reset);
    if (input.theme != null) {
        if (typeof input.theme === 'string' && !input.theme.trim())
            throw new ThemeError('INPUT', 'Tema tidak boleh kosong.');
        if (input.color != null || input.wallpaper != null || input.reset === true)
            throw new ThemeError('INPUT', 'Pilih theme, color, wallpaper, atau reset.');
        if (
            typeof input.theme === 'string' &&
            Object.hasOwn(
                CHAT_THEME_PRESETS,
                input.theme
                    .trim()
                    .toLowerCase()
                    .replace(/[\s_@]+/g, '-')
            )
        )
            input.scheme = resolveThemeScheme(input.theme);
        else if (
            typeof input.theme === 'string' &&
            (Object.hasOwn(COLOR_PRESETS, input.theme.trim().toLowerCase()) ||
                /^#?[\da-f]{6}$/i.test(input.theme.trim()))
        )
            input.color = input.theme;
        else input.wallpaper = input.theme;
    }
    if (input.bubble != null && input.colorSchemeId != null)
        throw new ThemeError('INPUT', 'Gunakan bubble atau colorSchemeId, bukan keduanya.');
    const bubble = input.bubble != null ? resolveThemeScheme(input.bubble) : input.colorSchemeId;
    if (bubble != null && (typeof bubble !== 'string' || !bubble.trim()))
        throw new ThemeError('INPUT', 'colorSchemeId tema tidak valid.');
    const sources = [
        input.reset === true,
        input.color != null,
        input.wallpaper != null,
        input.scheme != null,
    ].filter(Boolean).length;
    if (sources > 1 || (!sources && bubble == null) || (input.reset === true && bubble != null))
        throw new ThemeError(
            'INPUT',
            'Pilih satu tema/wallpaper dengan bubble opsional, atau reset.'
        );
    if (input.dimLevel != null) themeDim(input.dimLevel);
    if (typeof input.wallpaper === 'string' && !input.wallpaper.trim())
        throw new ThemeError('INPUT', 'Sumber wallpaper tidak boleh kosong.');
    if (input.reset === true) return [{ clear: true }];
    if (input.scheme) {
        const theme = { colorSchemeId: input.scheme, defaultWallpaper: {} };
        return bubble && bubble !== input.scheme ? [theme, { colorSchemeId: bubble }] : [theme];
    }
    const theme = bubble != null ? { colorSchemeId: bubble } : {};
    if (input.color != null) {
        if (typeof input.color !== 'string')
            throw new ThemeError('INPUT', 'Warna harus berupa #RRGGBB atau nama warna.');
        const value = input.color.trim().toLowerCase();
        const hex = Object.hasOwn(COLOR_PRESETS, value)
            ? COLOR_PRESETS[value]
            : value.replace(/^#/, '');
        if (!/^[\da-f]{6}$/i.test(hex))
            throw new ThemeError('INPUT', 'Warna harus berupa #RRGGBB atau nama warna.');
        theme.solidColor = { color: hex };
    }
    if (input.wallpaper != null)
        theme.customImage = {
            image: input.wallpaper,
            ...(input.dimLevel != null ? { dimLevel: input.dimLevel } : {}),
        };
    return [theme];
}

function normalizeChatTheme(theme, allowImage = false, elaina = false) {
    themeObject(theme, 'Tema');
    const setting = { clearTheme: themeBoolean(theme.clear) };
    if (theme.colorSchemeId != null) {
        if (typeof theme.colorSchemeId !== 'string' || !theme.colorSchemeId.trim())
            throw new ThemeError('INPUT', 'colorSchemeId tema tidak valid.');
        setting.colorSchemeId = theme.colorSchemeId;
    }
    const variants = [
        'solidColor',
        'stockImage',
        'defaultWallpaper',
        'customImage',
        'animatedWallpaper',
    ].filter((key) => theme[key] != null && theme[key] !== false);
    if (variants.length > 1 || (setting.clearTheme && (variants.length || setting.colorSchemeId)))
        throw new ThemeError(
            'INPUT',
            'Pilih satu wallpaper atau reset tema dalam satu pengiriman.'
        );
    if (!setting.clearTheme && !variants.length && !setting.colorSchemeId)
        throw new ThemeError(
            'INPUT',
            'Pengaturan tema kosong. Pilih warna, wallpaper, atau clear: true.'
        );
    const kind = variants[0];
    if (kind === 'solidColor') {
        const color = themeObject(theme.solidColor, 'solidColor');
        setting.solidColor = {
            backgroundLightArgb: themeArgb(color.colorLight ?? color.color, 0xffffffff),
            backgroundDarkArgb: themeArgb(color.colorDark ?? color.color, 0xff000000),
            isDoodleEnabled: themeBoolean(color.isDoodleEnabled),
        };
        if (color.doodleColorLight != null)
            setting.solidColor.doodleLightArgb = themeArgb(color.doodleColorLight);
        if (color.doodleColorDark != null)
            setting.solidColor.doodleDarkArgb = themeArgb(color.doodleColorDark);
    } else if (kind === 'defaultWallpaper') {
        const value =
            theme.defaultWallpaper === true
                ? { isDoodleEnabled: true }
                : themeObject(theme.defaultWallpaper, 'defaultWallpaper');
        setting.defaultWallpaper = { isDoodleEnabled: themeBoolean(value.isDoodleEnabled) };
    } else if (kind === 'stockImage' || kind === 'animatedWallpaper') {
        const value = theme[kind];
        const options = typeof value === 'string' ? {} : themeObject(value, kind);
        const field = kind === 'stockImage' ? 'stockImageId' : 'animatedWallpaperId';
        const id = options.id ?? options[field] ?? value;
        if (typeof id !== 'string' || !id.trim())
            throw new ThemeError('INPUT', 'ID wallpaper tidak valid.');
        setting[kind] = {
            [field]: id,
            dimLevel: themeDim(
                options.dimLevel ?? (options.opacity == null ? undefined : options.opacity / 100),
                kind === 'stockImage' ? 1 : 0
            ),
        };
    } else if (kind === 'customImage') {
        const image = themeObject(theme.customImage, 'customImage');
        const dimLevel = themeDim(image.dimLevel);
        if (image.image != null) {
            if (image.directPath || image.mediaKey)
                throw new ThemeError(
                    'INPUT',
                    'Pilih gambar baru atau data wallpaper yang sudah diupload.'
                );
            if (!allowImage)
                throw new ThemeError(
                    'UPLOAD',
                    'Gambar perlu diupload melalui sendChatTheme terlebih dahulu.'
                );
            setting.customImage = { image: image.image, dimLevel };
        } else {
            if (typeof image.directPath !== 'string' || !/^\/\S+$/.test(image.directPath))
                throw new ThemeError(
                    'UPLOAD',
                    'Data wallpaper tidak lengkap: directPath tidak valid.'
                );
            setting.customImage = {
                directPath: image.directPath,
                mediaKey: themeMediaBytes(image.mediaKey),
                fileEncSha256: themeMediaBytes(image.fileEncSha256),
                fileSha256: themeMediaBytes(image.fileSha256),
                dimLevel,
            };
        }
    }
    if (elaina) {
        if (theme.clear == null) delete setting.clearTheme;
        if (
            setting.defaultWallpaper &&
            theme.defaultWallpaper?.isDoodleEnabled == null &&
            theme.defaultWallpaper !== true
        )
            delete setting.defaultWallpaper.isDoodleEnabled;
        if (setting.solidColor && theme.solidColor.isDoodleEnabled == null)
            delete setting.solidColor.isDoodleEnabled;
        if (setting.customImage && theme.customImage.dimLevel == null)
            delete setting.customImage.dimLevel;
    }
    return setting;
}

function themeMessageContext(value = {}) {
    const input = themeObject(value, 'messageContextInfo');
    const secret = input.messageSecret ?? randomBytes(32);
    if (!(secret instanceof Uint8Array) || secret.length !== 32)
        throw new ThemeError('INPUT', 'messageSecret tema harus 32 byte.');
    const context = { messageSecret: Buffer.from(secret) };
    if (input.limitSharingV2 != null) {
        const sharing = themeObject(input.limitSharingV2, 'limitSharingV2');
        const result = {};
        for (const key of ['sharingLimited', 'initiatedByMe'])
            if (sharing[key] != null) result[key] = themeBoolean(sharing[key]);
        if (sharing.trigger != null) {
            const trigger =
                typeof sharing.trigger === 'string'
                    ? proto.LimitSharing.TriggerType[sharing.trigger]
                    : sharing.trigger;
            if (!Number.isInteger(trigger) || trigger < 0 || trigger > 3)
                throw new ThemeError('INPUT', 'Trigger limitSharingV2 tidak valid.');
            result.trigger = trigger;
        }
        if (sharing.limitSharingSettingTimestamp != null) {
            const value = sharing.limitSharingSettingTimestamp;
            if (
                !['number', 'string', 'bigint'].includes(typeof value) ||
                (typeof value === 'string' && !/^\d+$/.test(value))
            )
                throw new ThemeError('INPUT', 'Timestamp limitSharingV2 tidak valid.');
            const time = Number(value);
            if (!Number.isSafeInteger(time) || time < 0)
                throw new ThemeError('INPUT', 'Timestamp limitSharingV2 tidak valid.');
            result.limitSharingSettingTimestamp = time;
        }
        context.limitSharingV2 = result;
    }
    return context;
}

function encodeChatTheme(setting, timestamp, messageContextInfo) {
    if (!Number.isSafeInteger(timestamp) || timestamp < 0)
        throw new ThemeError('INPUT', 'Timestamp tema tidak valid.');
    const data = ProtoWriter.create().uint32(8).int64(timestamp);
    if (setting.clearTheme != null) data.uint32(16).bool(setting.clearTheme);
    if (setting.colorSchemeId != null) data.uint32(26).string(setting.colorSchemeId);
    if (setting.defaultWallpaper) {
        const nested = data.uint32(82).fork();
        if (setting.defaultWallpaper.isDoodleEnabled != null)
            nested.uint32(8).bool(setting.defaultWallpaper.isDoodleEnabled);
        nested.ldelim();
    }
    if (setting.solidColor) {
        const color = setting.solidColor;
        const nested = data
            .uint32(90)
            .fork()
            .uint32(13)
            .fixed32(color.backgroundLightArgb)
            .uint32(21)
            .fixed32(color.backgroundDarkArgb);
        if (color.isDoodleEnabled != null) nested.uint32(24).bool(color.isDoodleEnabled);
        if (color.doodleLightArgb != null) nested.uint32(37).fixed32(color.doodleLightArgb);
        if (color.doodleDarkArgb != null) nested.uint32(45).fixed32(color.doodleDarkArgb);
        nested.ldelim();
    }
    if (setting.stockImage)
        data.uint32(98)
            .fork()
            .uint32(10)
            .string(setting.stockImage.stockImageId)
            .uint32(21)
            .float(setting.stockImage.dimLevel)
            .ldelim();
    if (setting.customImage) {
        const image = setting.customImage;
        const nested = data
            .uint32(106)
            .fork()
            .uint32(10)
            .string(image.directPath)
            .uint32(18)
            .bytes(image.mediaKey)
            .uint32(26)
            .bytes(image.fileEncSha256)
            .uint32(34)
            .bytes(image.fileSha256);
        if (image.dimLevel != null) nested.uint32(45).float(image.dimLevel);
        nested.ldelim();
    }
    if (setting.animatedWallpaper)
        data.uint32(114)
            .fork()
            .uint32(10)
            .string(setting.animatedWallpaper.animatedWallpaperId)
            .uint32(21)
            .float(setting.animatedWallpaper.dimLevel)
            .ldelim();
    const message = ProtoWriter.create()
        .uint32(98)
        .fork()
        .uint32(16)
        .int32(CHAT_THEME_PROTOCOL_TYPE)
        .uint32(242)
        .bytes(data.finish())
        .ldelim();
    if (messageContextInfo)
        message.uint32(282).bytes(proto.MessageContextInfo.encode(messageContextInfo).finish());
    return message.finish();
}

export function buildChatThemePayload(theme, timestamp = Date.now(), messageContextInfo) {
    return encodeChatTheme(
        normalizeChatTheme(theme),
        timestamp,
        messageContextInfo === undefined ? undefined : themeMessageContext(messageContextInfo)
    );
}
export function buildThemePayload(theme, timestamp = Date.now()) {
    if (theme?.mode === 'reset') return buildChatThemePayload({ clear: true }, timestamp);
    if (theme?.mode === 'color' && /^[\da-f]{6}$/i.test(theme.hex))
        return buildChatThemePayload({ solidColor: { color: theme.hex } }, timestamp);
    if (theme?.mode === 'wallpaper')
        return buildChatThemePayload({ customImage: theme.media }, timestamp);
    throw new ThemeError('INPUT', 'Mode tema tidak valid.');
}

async function readWallpaperSource(source) {
    if (source instanceof Uint8Array) {
        if (!source.length || source.length > MAX_IMAGE_BYTES)
            throw new ThemeError('IMAGE', 'Ukuran foto harus 1 byte sampai 10 MB.');
        return Buffer.from(source);
    }
    let stream = source?.stream;
    if (!stream) {
        const url = typeof source === 'string' || source instanceof URL ? source : source?.url;
        if (typeof url !== 'string' && !(url instanceof URL))
            throw new ThemeError(
                'IMAGE',
                'Sumber wallpaper harus berupa buffer, file, URL, atau stream.'
            );
        if (/^https?:\/\//i.test(String(url))) {
            const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
            if (!response.ok || !response.body)
                throw new ThemeError('IMAGE', 'Gambar wallpaper tidak dapat diunduh.');
            if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) {
                await response.body.cancel();
                throw new ThemeError('IMAGE', 'Ukuran foto maksimal 10 MB.');
            }
            stream = response.body;
        } else {
            if (/^[a-z][a-z\d+.-]*:/i.test(String(url)) && !String(url).startsWith('file:'))
                throw new ThemeError('IMAGE', 'Protokol URL gambar tidak didukung.');
            stream = createReadStream(String(url).startsWith('file:') ? new URL(url) : url);
        }
    }
    if (typeof stream[Symbol.asyncIterator] !== 'function')
        throw new ThemeError('IMAGE', 'Stream wallpaper tidak valid.');
    const chunks = [];
    let length = 0;
    try {
        for await (const chunk of stream) {
            const bytes = Buffer.from(chunk);
            length += bytes.length;
            if (length > MAX_IMAGE_BYTES)
                throw new ThemeError('IMAGE', 'Ukuran foto maksimal 10 MB.');
            chunks.push(bytes);
        }
    } finally {
        stream.destroy?.();
    }
    if (!length) throw new ThemeError('IMAGE', 'Gambar wallpaper kosong.');
    return Buffer.concat(chunks);
}

const pendingChatThemes = new WeakMap();
export async function setThemeGroup(sock, groupJid, content, options = {}) {
    if (!/^\d[\d-]*@g\.us$/.test(groupJid || ''))
        throw new ThemeError('GROUP', 'Tema hanya dapat dikirim ke grup WhatsApp.');
    if (typeof content === 'string' && /^(example|examples|contoh|list)$/i.test(content.trim()))
        return getChatThemeExamples();
    return sendThemeSequence(sock, groupJid, themeUpdates(content), { ...options, elaina: true });
}
export async function sendChatTheme(sock, groupJid, theme, options = {}) {
    return sendThemeSequence(sock, groupJid, [theme], options);
}
async function sendThemeSequence(
    sock,
    groupJid,
    themes,
    {
        metadata,
        timestamp,
        ackTimeoutMs = THEME_ACK_TIMEOUT_MS,
        elaina = false,
        messageContextInfo,
    } = {}
) {
    assertThemeSocket(sock, groupJid);
    if (!Number.isInteger(ackTimeoutMs) || ackTimeoutMs < 1)
        throw new ThemeError('INPUT', 'Batas waktu konfirmasi tema tidak valid.');
    if (timestamp != null && (!Number.isSafeInteger(timestamp) || timestamp < 0))
        throw new ThemeError('INPUT', 'Timestamp tema tidak valid.');
    const start = timestamp ?? Date.now();
    if (!Number.isSafeInteger(start + themes.length - 1))
        throw new ThemeError('INPUT', 'Timestamp tema tidak valid.');
    const settings = themes.map((theme) => normalizeChatTheme(theme, true, elaina));
    const contexts = settings.map(() => themeMessageContext(messageContextInfo));
    const active = pendingChatThemes.get(sock) || new Set();
    if (active.has(groupJid))
        throw new ThemeError('BUSY', 'Perubahan tema grup ini masih diproses. Tunggu sebentar.');
    pendingChatThemes.set(sock, active);
    active.add(groupJid);
    let stage = 'metadata';
    const acceptedMessageIds = [];
    try {
        const meta = metadata || (await sock.groupMetadata(groupJid));
        if (
            !meta ||
            !Array.isArray(meta.participants) ||
            !meta.participants.length ||
            (meta.id && meta.id !== groupJid)
        )
            throw new ThemeError('GROUP', 'Metadata atau anggota grup tidak tersedia.');
        if (meta.restrict && !groupPermissions(sock, {}, meta).botAdmin)
            throw new ThemeError(
                'GROUP',
                'Bot harus admin untuk mengubah tema grup yang membatasi perubahan info.'
            );
        for (const [index, setting] of settings.entries()) {
            if (setting.customImage?.image != null) {
                stage = 'download';
                const bytes = await readWallpaperSource(setting.customImage.image);
                stage = 'normalize';
                const image = await normalizeWallpaper(bytes);
                stage = 'upload';
                setting.customImage = {
                    ...(await uploadWallpaper(sock, image)),
                    dimLevel: setting.customImage.dimLevel,
                };
            }
            stage = 'payload';
            const payload = encodeChatTheme(setting, start + index, contexts[index]);
            console.info(
                '[group-theme:payload]',
                JSON.stringify({
                    wallpaper:
                        [
                            'customImage',
                            'solidColor',
                            'defaultWallpaper',
                            'stockImage',
                            'animatedWallpaper',
                        ].find((kind) => setting[kind]) || null,
                    colorSchemeId: setting.colorSchemeId,
                    hkdf: setting.customImage ? WALLPAPER_HKDF_INFO : undefined,
                    messageSecretBytes: contexts[index].messageSecret.length,
                    hasLimitSharingV2: Boolean(contexts[index].limitSharingV2),
                })
            );
            stage = 'publish';
            acceptedMessageIds.push(
                await publishGroupTheme(sock, groupJid, payload, meta, { ackTimeoutMs })
            );
        }
        return acceptedMessageIds.at(-1);
    } catch (error) {
        if (error instanceof Error && !error.stage) error.stage = stage;
        if (error instanceof Error && acceptedMessageIds.length)
            error.acceptedMessageIds = acceptedMessageIds;
        throw error;
    } finally {
        active.delete(groupJid);
        if (!active.size) pendingChatThemes.delete(sock);
    }
}

export function installChatThemeHelper(sock) {
    Object.defineProperty(sock, 'sendChatTheme', {
        configurable: true,
        writable: true,
        value: (jid, theme, options) => sendChatTheme(sock, jid, theme, options),
    });
    const set = (jid, theme, options) => setThemeGroup(sock, jid, theme, options);
    for (const name of ['setThemeGroup', 'setThemGroup', 'setTgemGroup'])
        Object.defineProperty(sock, name, { configurable: true, writable: true, value: set });
    return sock;
}

export function encryptWallpaper(image, mediaKey = randomBytes(32)) {
    if (!Buffer.isBuffer(image) || !image.length || image.length > MAX_IMAGE_BYTES)
        throw new ThemeError('IMAGE', 'Ukuran gambar harus 1 byte sampai 10 MB.');
    if (!Buffer.isBuffer(mediaKey) || mediaKey.length !== 32)
        throw new ThemeError('UPLOAD', 'Kunci media tidak valid.');
    const expanded = Buffer.from(
        hkdfSync('sha256', mediaKey, Buffer.alloc(0), Buffer.from(WALLPAPER_HKDF_INFO), 112)
    );
    const iv = expanded.subarray(0, 16);
    const cipher = createCipheriv('aes-256-cbc', expanded.subarray(16, 48), iv);
    const ciphertext = Buffer.concat([cipher.update(image), cipher.final()]);
    const mac = createHmac('sha256', expanded.subarray(48, 80))
        .update(iv)
        .update(ciphertext)
        .digest()
        .subarray(0, 10);
    const ciphertextHmac = Buffer.concat([ciphertext, mac]);
    return {
        mediaKey,
        fileEncSha256: createHash('sha256').update(ciphertextHmac).digest(),
        fileSha256: createHash('sha256').update(image).digest(),
        ciphertextHmac,
    };
}
export function isImageMessage(message) {
    if (!message) return false;
    const type = message.mtype || message.type || message.mediaType;
    const mime =
        message.mimetype ||
        message.mime ||
        message.msg?.mimetype ||
        message.mediaMessage?.imageMessage?.mimetype ||
        '';
    return type !== 'stickerMessage' && (type === 'imageMessage' || /^image\//i.test(mime));
}
export function isWallpaperMessage(message) {
    if (isImageMessage(message)) return true;
    if (!message || (message.mtype || message.type || message.mediaType) === 'stickerMessage')
        return false;
    const type = message.mtype || message.type || message.mediaType;
    const mime =
        message.mimetype ||
        message.mime ||
        message.msg?.mimetype ||
        message.mediaMessage?.videoMessage?.mimetype ||
        '';
    return type === 'videoMessage' || /^video\//i.test(mime);
}
export async function readImage(message, { download = downloadContentFromMessage } = {}) {
    if (!isWallpaperMessage(message))
        throw new ThemeError('IMAGE', 'Reply atau kirim foto/GIF/video, bukan stiker.');
    const descriptor =
        message.mediaMessage?.imageMessage ||
        message.mediaMessage?.videoMessage ||
        message.mediaMessage?.documentMessage ||
        message.msg ||
        message;
    if (Number(descriptor.fileLength || message.fileLength || 0) > MAX_IMAGE_BYTES)
        throw new ThemeError('IMAGE', 'Ukuran foto maksimal 10 MB.');
    let buffer;
    if (descriptor.mediaKey && (descriptor.url || descriptor.directPath)) {
        const messageType = message.mtype || message.type || message.mediaType;
        const type =
            messageType === 'documentMessage'
                ? 'document'
                : messageType === 'videoMessage' ||
                    /^video\//i.test(descriptor.mimetype || message.mimetype || '')
                  ? 'video'
                  : 'image';
        const stream = await download(descriptor, type, {
            options: { signal: AbortSignal.timeout(30000) },
        });
        const chunks = [];
        let length = 0;
        try {
            for await (const chunk of stream) {
                length += chunk.length;
                if (length > MAX_IMAGE_BYTES)
                    throw new ThemeError('IMAGE', 'Ukuran foto maksimal 10 MB.');
                chunks.push(Buffer.from(chunk));
            }
        } finally {
            stream.destroy?.();
        }
        buffer = Buffer.concat(chunks);
    } else if (typeof message.download === 'function') buffer = await message.download();
    if (!Buffer.isBuffer(buffer) || !buffer.length)
        throw new ThemeError('IMAGE', 'Foto tidak bisa diunduh. Kirim ulang foto lalu coba lagi.');
    if (buffer.length > MAX_IMAGE_BYTES)
        throw new ThemeError('IMAGE', 'Ukuran foto maksimal 10 MB.');
    return buffer;
}
function animatedWallpaper(buffer) {
    if (['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6))) return true;
    if (buffer.length < 12) return false;
    const brand = buffer.toString('ascii', 8, 12);
    return (
        (buffer.toString('ascii', 4, 8) === 'ftyp' &&
            !/^(avif|avis|heic|heix|hevc|hevx|mif1|msf1)$/.test(brand)) ||
        buffer.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])) ||
        (buffer.toString('ascii', 0, 4) === 'RIFF' && brand === 'AVI ')
    );
}
async function firstWallpaperFrame(buffer, executable) {
    const directory = await mkdtemp(join(tmpdir(), 'kanata-chat-wallpaper-'));
    try {
        const source = join(directory, 'source');
        await writeFile(source, buffer, { mode: 0o600 });
        return await new Promise((resolve, reject) => {
            const child = spawn(
                executable,
                [
                    '-hide_banner',
                    '-loglevel',
                    'error',
                    '-threads',
                    '1',
                    '-i',
                    source,
                    '-an',
                    '-sn',
                    '-dn',
                    '-map_metadata',
                    '-1',
                    '-vf',
                    'scale=1080:1080:force_original_aspect_ratio=decrease',
                    '-frames:v',
                    '1',
                    '-threads',
                    '1',
                    '-c:v',
                    'mjpeg',
                    '-f',
                    'image2pipe',
                    'pipe:1',
                ],
                { stdio: ['ignore', 'pipe', 'pipe'] }
            );
            const chunks = [];
            let size = 0;
            let failure;
            const timer = setTimeout(() => {
                failure = new ThemeError(
                    'IMAGE',
                    'Konversi GIF/video terlalu lama. Gunakan foto atau video yang lebih kecil.'
                );
                child.kill('SIGKILL');
            }, 30_000);
            child.once('error', () => {
                clearTimeout(timer);
                reject(
                    new ThemeError(
                        'IMAGE',
                        'FFmpeg tidak tersedia untuk mengubah GIF/video menjadi wallpaper JPEG.'
                    )
                );
            });
            child.stdout.on('data', (chunk) => {
                size += chunk.length;
                if (size > MAX_IMAGE_BYTES) {
                    failure = new ThemeError('IMAGE', 'Hasil konversi wallpaper melebihi 10 MB.');
                    child.kill('SIGKILL');
                } else chunks.push(chunk);
            });
            child.stderr.resume();
            child.once('close', (code) => {
                clearTimeout(timer);
                if (failure) reject(failure);
                else if (code !== 0 || !size)
                    reject(
                        new ThemeError(
                            'IMAGE',
                            'GIF/video tidak bisa dikonversi menjadi wallpaper. Kirim foto atau media lain.'
                        )
                    );
                else resolve(Buffer.concat(chunks));
            });
        });
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
}
export async function normalizeWallpaper(buffer, { ffmpeg = 'ffmpeg' } = {}) {
    if (!Buffer.isBuffer(buffer) || !buffer.length || buffer.length > MAX_IMAGE_BYTES)
        throw new ThemeError('IMAGE', 'Ukuran foto maksimal 10 MB.');
    if (animatedWallpaper(buffer)) return firstWallpaperFrame(buffer, ffmpeg);
    try {
        const meta = await sharp(buffer, {
            limitInputPixels: 40000000,
            failOn: 'error',
        }).metadata();
        if (!['jpeg', 'png', 'webp', 'heif', 'avif', 'gif'].includes(meta.format))
            throw new Error('Unsupported image');
        return Buffer.from(buffer);
    } catch {
        throw new ThemeError(
            'IMAGE',
            'Foto rusak, format tidak didukung, atau resolusinya terlalu besar. Gunakan foto JPG/PNG/WebP maksimal 40 megapiksel.'
        );
    }
}
export async function uploadWallpaper(sock, image, { request = fetch } = {}) {
    if (typeof sock.refreshMediaConn !== 'function')
        throw new ThemeError('SUPPORT', 'Koneksi upload Baileys belum tersedia.');
    const encrypted = encryptWallpaper(image);
    const token = encrypted.fileEncSha256.toString('base64url');
    const signal = AbortSignal.timeout(60000);
    for (let attempt = 0; attempt < 2 && !signal.aborted; attempt++) {
        const media = await sock.refreshMediaConn(Boolean(attempt));
        if (!media?.auth || !Array.isArray(media.hosts))
            throw new ThemeError('UPLOAD', 'Server upload WhatsApp tidak tersedia.');
        for (const host of media.hosts) {
            if (
                !/^[a-z0-9.-]+$/i.test(host.hostname || '') ||
                (host.maxContentLengthBytes > 0 &&
                    encrypted.ciphertextHmac.length > host.maxContentLengthBytes)
            )
                continue;
            try {
                const url = `https://${host.hostname}/mms/chat-wallpaper-image/${token}?auth=${encodeURIComponent(media.auth)}&token=${token}`;
                const response = await request(url, {
                    method: 'POST',
                    headers: {
                        'Content-Type': 'application/octet-stream',
                        Origin: 'https://web.whatsapp.com',
                    },
                    body: encrypted.ciphertextHmac,
                    signal,
                });
                if (response.status === 401 || response.status === 403) break;
                if (!response.ok) continue;
                const data = await response.json();
                if (!/^\/\S+$/.test(data?.direct_path || '')) continue;
                return {
                    directPath: data.direct_path,
                    mediaKey: encrypted.mediaKey,
                    fileEncSha256: encrypted.fileEncSha256,
                    fileSha256: encrypted.fileSha256,
                };
            } catch {
                /* Upload retries reuse identical encrypted bytes and token. */
            }
        }
    }
    throw new ThemeError('UPLOAD', 'Upload wallpaper ke WhatsApp gagal. Coba lagi nanti.');
}

function normalized(value, server = 's.whatsapp.net') {
    if (!value || typeof value !== 'string') return '';
    const jid = /^\d+$/.test(value) ? `${value}@${server}` : value;
    return jid.includes('@') ? jidNormalizedUser(jid) : '';
}
function identities(participant) {
    return [
        normalized(participant?.id),
        normalized(participant?.jid),
        normalized(participant?.lid, 'lid'),
        normalized(participant?.phoneNumber),
        normalized(participant?.pn),
    ].filter(Boolean);
}
export function groupPermissions(sock, message, metadata, owner = false) {
    const senderIds = new Set(
        [message.sender, message.key?.participant, message.key?.participantAlt]
            .map((x) => normalized(x))
            .filter(Boolean)
    );
    const me = sock.authState?.creds?.me || {};
    const botIds = new Set([...identities(sock.user), ...identities(me)]);
    const admin = (p) =>
        p.admin === 'admin' ||
        p.admin === 'superadmin' ||
        p.isAdmin === true ||
        p.isSuperAdmin === true;
    const members = Array.isArray(metadata.participants) ? metadata.participants : [];
    const senderAdmin = members.some(
        (p) => admin(p) && identities(p).some((id) => senderIds.has(id))
    );
    const botAdmin = members.some((p) => admin(p) && identities(p).some((id) => botIds.has(id)));
    return { allowed: owner || senderAdmin, botAdmin, restricted: Boolean(metadata.restrict) };
}
function themeAckWaiter(sock, groupJid, id, timeoutMs) {
    let settle;
    let timer;
    let finished = false;
    const event = `TAG:${id}`;
    const promise = new Promise((resolve, reject) => {
        settle = (error, node) => {
            if (finished) return;
            finished = true;
            clearTimeout(timer);
            sock.ws.off(event, onAck);
            sock.ws.off('close', onClose);
            sock.ws.off('error', onClose);
            sock.ev?.off('connection.update', onConnection);
            if (error) {
                error.stage = 'ack';
                reject(error);
            } else resolve(node);
        };
    });
    function onAck(node) {
        if (
            node?.tag !== 'ack' ||
            node.attrs?.class !== 'message' ||
            node.attrs.id !== id ||
            (node.attrs.from && node.attrs.from !== groupJid)
        )
            return;
        const errorNode = Array.isArray(node.content)
            ? node.content.find((child) => child.tag === 'error')
            : undefined;
        const value = node.attrs.error ?? errorNode?.attrs?.code;
        if (errorNode || (value != null && String(value) !== '0')) {
            const code = /^\d{3,5}$/.test(String(value)) ? String(value) : 'UNKNOWN';
            const hint =
                code === '403'
                    ? ' Periksa izin admin bot di grup.'
                    : code === '479'
                      ? ' Server menolak format atau dukungan fitur tema pada pesan ini.'
                      : '';
            const error = new ThemeError(
                'ACK_REJECTED',
                `WhatsApp menolak perubahan tema (kode ${code}).${hint}`
            );
            error.serverCode = code;
            settle(error);
        } else settle(null, node);
    }
    function onClose() {
        settle(
            new ThemeError(
                'ACK_CONNECTION',
                'Koneksi WhatsApp terputus sebelum konfirmasi tema diterima. Hasil perubahan belum diketahui; periksa grup sebelum mengulang.'
            )
        );
    }
    function onConnection(update) {
        if (update.connection === 'close') onClose();
    }
    sock.ws.on(event, onAck);
    sock.ws.on('close', onClose);
    sock.ws.on('error', onClose);
    sock.ev?.on('connection.update', onConnection);
    timer = setTimeout(() => {
        settle(
            new ThemeError(
                'ACK_TIMEOUT',
                `Belum ada konfirmasi dari WhatsApp dalam ${timeoutMs / 1000} detik. Hasil perubahan belum diketahui; periksa grup sebelum mengulang.`
            )
        );
    }, timeoutMs);
    if (sock.ws.isOpen === false) onClose();
    return { promise, cancel: () => settle() };
}
function assertThemeSocket(sock, groupJid) {
    if (!/^\d[\d-]*@g\.us$/.test(groupJid || ''))
        throw new ThemeError('GROUP', 'Tema hanya dapat dikirim ke grup WhatsApp.');
    if (sock?.transport === 'zapo') {
        if (typeof sock.publishChatTheme !== 'function') {
            throw new ThemeError(
                'SUPPORT',
                'Transport tema Zapo belum terpasang. Muat ulang proses bot.'
            );
        }
        sock.assertChatThemeSupport?.();
        return;
    }
    const creds = sock?.authState?.creds;
    const keys = sock?.authState?.keys;
    if (
        !creds?.me?.id ||
        !keys?.transaction ||
        !keys?.get ||
        !keys?.set ||
        !sock.signalRepository?.encryptGroupMessage ||
        !sock.ws?.on ||
        !sock.ws?.off ||
        ![
            'groupMetadata',
            'getUSyncDevices',
            'assertSessions',
            'createParticipantNodes',
            'sendNode',
        ].every((key) => typeof sock[key] === 'function')
    )
        throw new ThemeError('SUPPORT', 'Socket Baileys ini belum mendukung pengiriman tema grup.');
    if (keys.isInTransaction?.())
        throw new ThemeError(
            'SUPPORT',
            'Pengiriman tema harus dijalankan di luar transaksi enkripsi lain.'
        );
    if (sock.ws.isOpen === false)
        throw new ThemeError(
            'CONNECTION',
            'Koneksi WhatsApp belum terbuka. Coba setelah bot tersambung kembali.'
        );
}

// Commit consumed Signal keys before sending. An uncertain ACK cannot roll them back.
export async function publishGroupTheme(
    sock,
    groupJid,
    payload,
    metadata,
    { ackTimeoutMs = THEME_ACK_TIMEOUT_MS } = {}
) {
    assertThemeSocket(sock, groupJid);
    if (!Buffer.isBuffer(payload) || !payload.length)
        throw new ThemeError('INPUT', 'Payload tema kosong.');
    if (!Number.isInteger(ackTimeoutMs) || ackTimeoutMs < 1)
        throw new ThemeError('INPUT', 'Batas waktu konfirmasi tema tidak valid.');
    if (sock.transport === 'zapo') {
        return sock.publishChatTheme(
            groupJid,
            payload,
            metadata || (await sock.groupMetadata(groupJid)),
            { ackTimeoutMs }
        );
    }
    const { creds, keys } = sock.authState;
    const meta = metadata || (await sock.groupMetadata(groupJid));
    if (
        !meta ||
        !Array.isArray(meta.participants) ||
        !meta.participants.length ||
        (meta.id && meta.id !== groupJid)
    )
        throw new ThemeError('GROUP', 'Metadata atau anggota grup tidak tersedia.');
    const addressingMode = meta.addressingMode || 'lid';
    if (!['pn', 'lid'].includes(addressingMode))
        throw new ThemeError('ADDRESSING', 'Mode identitas grup tidak dikenali.');
    const server = addressingMode === 'lid' ? 'lid' : 's.whatsapp.net';
    const sender = addressingMode === 'lid' ? creds.me.lid : creds.me.id;
    if (jidDecode(sender || '')?.server !== server)
        throw new ThemeError(
            'ADDRESSING',
            'Identitas bot belum sesuai dengan mode PN/LID grup. Sambungkan ulang bot sebelum mencoba lagi.'
        );
    const participantJids = meta.participants.map((participant) =>
        identities(participant).find((jid) => jidDecode(jid)?.server === server)
    );
    if (participantJids.some((jid) => !jid))
        throw new ThemeError(
            'ADDRESSING',
            'Identitas PN/LID sebagian anggota grup belum tersedia. Coba lagi setelah metadata grup diperbarui.'
        );
    const id = generateMessageIDV2(creds.me.id);
    let stage = 'devices';
    const log = (detail) =>
        console.info('[group-theme:publish]', JSON.stringify({ id, addressingMode, ...detail }));
    try {
        const devices = await sock.getUSyncDevices([...new Set(participantJids)], false, false);
        if (!Array.isArray(devices))
            throw new ThemeError('GROUP', 'Daftar perangkat anggota grup tidak tersedia.');
        const eligible = [
            ...new Set(
                devices
                    .filter(
                        (d) =>
                            d.jid &&
                            !isHostedLidUser(d.jid) &&
                            !isHostedPnUser(d.jid) &&
                            d.device !== 99 &&
                            jidDecode(d.jid)?.device !== 99 &&
                            d.jid !== sender
                    )
                    .map((d) => d.jid)
            ),
        ];
        if (!eligible.length)
            throw new ThemeError(
                'GROUP',
                'Tidak ada perangkat anggota grup yang dapat menerima tema.'
            );
        if (
            eligible.some(
                (jid) =>
                    jidDecode(jid)?.server !== server || !participantJids.includes(normalized(jid))
            )
        )
            throw new ThemeError(
                'ADDRESSING',
                'Daftar perangkat tidak sesuai identitas PN/LID anggota grup.'
            );
        log({ stage, devices: eligible.length });
        stage = 'encrypt';
        const { node, recipients } = await keys.transaction(async () => {
            const memory = (await keys.get('sender-key-memory', [groupJid]))[groupJid] || {};
            const hasKey =
                typeof sock.signalRepository.hasSenderKey !== 'function' ||
                (await sock.signalRepository.hasSenderKey({ group: groupJid, meId: sender }));
            const recipients = eligible.filter((jid) => !hasKey || !memory[jid]);
            const { ciphertext, senderKeyDistributionMessage } =
                await sock.signalRepository.encryptGroupMessage({
                    group: groupJid,
                    data: writeRandomPadMax16(payload),
                    meId: sender,
                });
            const content = [
                {
                    tag: 'enc',
                    attrs: { v: '2', type: 'skmsg', mediatype: 'chat_theme' },
                    content: ciphertext,
                },
            ];
            if (recipients.length) {
                await sock.assertSessions(recipients);
                const distribution = await sock.createParticipantNodes(
                    recipients,
                    {
                        senderKeyDistributionMessage: {
                            groupId: groupJid,
                            axolotlSenderKeyDistributionMessage: senderKeyDistributionMessage,
                        },
                    },
                    { mediatype: 'chat_theme' }
                );
                const nodes = distribution.nodes || [];
                if (
                    nodes.length !== recipients.length ||
                    !recipients.every((jid) => nodes.some((node) => node.attrs?.jid === jid))
                )
                    throw new ThemeError(
                        'ENCRYPT',
                        'Kunci enkripsi belum bisa dikirim ke semua perangkat. Coba lagi nanti.'
                    );
                content.push({ tag: 'participants', attrs: {}, content: nodes });
                if (distribution.shouldIncludeDeviceIdentity) {
                    if (!creds.account)
                        throw new ThemeError('ENCRYPT', 'Identitas perangkat bot belum tersedia.');
                    content.push({
                        tag: 'device-identity',
                        attrs: {},
                        content: encodeSignedDeviceIdentity(creds.account, true),
                    });
                }
            }
            return {
                node: {
                    tag: 'message',
                    attrs: { to: groupJid, id, type: 'media', addressing_mode: addressingMode },
                    content,
                },
                recipients,
            };
        }, creds.me.id);
        stage = 'ack';
        const waiter = themeAckWaiter(sock, groupJid, id, ackTimeoutMs);
        log({ stage: 'send', devices: eligible.length, distribution: recipients.length });
        try {
            await Promise.all([
                Promise.resolve().then(async () => {
                    try {
                        await sock.sendNode(node);
                    } catch {
                        const error = new ThemeError(
                            'SEND',
                            'Pengiriman tema terputus sebelum konfirmasi. Hasil perubahan belum diketahui; periksa grup sebelum mengulang.'
                        );
                        error.stage = 'send';
                        throw error;
                    }
                }),
                waiter.promise,
            ]);
        } finally {
            waiter.cancel();
        }
        log({ stage: 'accepted' });
        if (recipients.length) {
            try {
                await keys.transaction(async () => {
                    const memory = {
                        ...((await keys.get('sender-key-memory', [groupJid]))[groupJid] || {}),
                    };
                    for (const jid of recipients) memory[jid] = true;
                    await keys.set({ 'sender-key-memory': { [groupJid]: memory } });
                }, creds.me.id);
            } catch {
                log({ stage: 'distribution-memory', code: 'STORE' });
            }
        }
        return id;
    } catch (error) {
        log({
            stage: error.stage || stage,
            code: error.code || error.name,
            serverCode: error.serverCode,
        });
        throw error;
    }
}
