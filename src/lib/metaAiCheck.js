/**
 * Meta AI Content Check — cek sinyal AI (C2PA, IPTC, watermark Meta, audio match).
 * Sumber: https://www.meta.com/actions/ai-content-check/ (publik, tanpa login)
 *
 * Alur: buka halaman (cookie datr + token LSD) → simpan teks / upload file → analyze (polling).
 * Halaman wajib diambil dengan header navigasi lengkap. Native fetch menimpa Sec-Fetch-Mode
 * jadi "cors" sehingga cookie datr tidak diberikan dan GraphQL menolak (1357012) — pakai axios.
 */

const ORIGIN = 'https://www.meta.com';
const PAGE_URL = `${ORIGIN}/actions/ai-content-check/`;
const UPLOAD_URL = 'https://rupload.www.meta.com/ai_detection_tool';
const USER_AGENT =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36';

// Persisted query ID dari bundle JS Meta. Jika Meta merilis versi baru dan ID lama dicabut, perbarui di sini.
const OPERATIONS = {
    saveText: ['MDCWwwAIIdentificationRootSaveTextMutation', '29177603288559295'],
    createUpload: ['MDCWwwAIIdentificationRootCreateUploadSessionMutation', '28431619553188617'],
    finalizeUpload: ['MDCWwwAIIdentificationRootFinalizeUploadMutation', '28674383612188772'],
    analyze: ['MDCWwwAIIdentificationRootAnalyzeForReportMutation', '40573069125671717'],
};

const MIME_BY_EXT = {
    jpg: 'image/jpeg',
    jpeg: 'image/jpeg',
    png: 'image/png',
    gif: 'image/gif',
    webp: 'image/webp',
    mp4: 'video/mp4',
    m4v: 'video/mp4',
    mov: 'video/quicktime',
    webm: 'video/webm',
    wav: 'audio/wav',
    mp3: 'audio/mpeg',
    m4a: 'audio/mp4',
    aac: 'audio/aac',
    ogg: 'audio/ogg',
    oga: 'audio/ogg',
    opus: 'audio/ogg',
    flac: 'audio/flac',
};

const UPSTREAM_ERRORS = {
    1675049: [429, 'Kena rate limit Meta. Tunggu beberapa saat lalu coba lagi.'],
    1675048: [503, 'Layanan Meta sedang penuh. Coba lagi nanti.'],
    1675012: [400, 'Konten ditolak Meta: input tidak valid.'],
    1357001: [502, 'Meta menolak sesi (not authorized).'],
    1675006: [502, 'Meta menolak sesi (not authorized).'],
};

const ANALYSIS_ERRORS = {
    THIRD_PARTY_LINK: [400, 'Link harus berupa postingan Meta (Instagram, Facebook, Threads).'],
    POST_NOT_PUBLIC_OR_UNAVAILABLE: [404, 'Postingan tidak publik atau tidak tersedia.'],
    MULTIPLE_MEDIA: [
        422,
        'Postingan berisi lebih dari satu media. Unduh lalu periksa satu per satu sebagai file.',
    ],
};

const SUMMARY = {
    AI_SIGNALS_FOUND: 'Sinyal AI ditemukan.',
    UNVERIFIED_AI_SIGNALS_ONLY: 'Ada sinyal AI, tetapi sumbernya tidak bisa diverifikasi.',
    NO_AI_SIGNALS_FOUND:
        'Tidak ada sinyal AI yang ditemukan. Ini bukan bukti bahwa konten dibuat tanpa AI.',
};

export const MAX_FILE_SIZE = 100 * 1024 * 1024;
const MIN_WORDS = 300;
const POLL_INTERVAL = 2000;
const POLL_TIMEOUT = 120000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function fail(status, message) {
    return Object.assign(new Error(message), { status });
}

function upstreamError(code, fallback) {
    const [status, message] = UPSTREAM_ERRORS[code] || [
        502,
        `${fallback}${code ? ` (kode ${code})` : ''}`,
    ];
    return fail(status, message);
}

function countWords(text) {
    let total = 0;
    for (const part of new Intl.Segmenter(undefined, { granularity: 'word' }).segment(text)) {
        if (part.isWordLike) total++;
    }
    return total;
}

function describeFile(file) {
    // multer membaca nama file sebagai latin1
    const name = Buffer.from(file.originalname, 'latin1').toString('utf8');
    const mime = MIME_BY_EXT[name.split('.').pop().toLowerCase()];
    if (!mime) {
        throw fail(
            415,
            `Format file tidak didukung. Gunakan: ${Object.keys(MIME_BY_EXT).join(', ')}`
        );
    }
    if (!file.size) throw fail(400, 'File kosong.');
    if (file.size > MAX_FILE_SIZE) throw fail(413, 'Ukuran file maksimal 100 MB.');
    return { name, mime };
}

function parseBody(raw) {
    try {
        // Respons Meta bisa berawalan "for (;;);" dan berisi beberapa baris JSON (streaming)
        return JSON.parse(
            String(raw)
                .replace(/^for \(;;\);/, '')
                .split('\n')[0]
        );
    } catch {
        return null;
    }
}

export function createAiCheckService({ httpClient, logger }) {
    const request = (config) =>
        httpClient.request({
            timeout: 60000,
            responseType: 'text',
            transformResponse: (body) => body,
            validateStatus: () => true,
            ...config,
        });

    async function openSession() {
        const res = await request({
            url: PAGE_URL,
            headers: {
                'User-Agent': USER_AGENT,
                Accept: 'text/html,application/xhtml+xml',
                'Accept-Language': 'en-US,en;q=0.9',
                'Sec-Fetch-Site': 'none',
                'Sec-Fetch-Mode': 'navigate',
                'Sec-Fetch-Dest': 'document',
            },
        });

        const html = String(res.data);
        const pick = (re) => html.match(re)?.[1] ?? '';
        const lsd = pick(/"LSD",\[\],\{"token":"([^"]+)"/);
        if (res.status !== 200 || !lsd) {
            throw fail(502, `Gagal membuka sesi Meta (HTTP ${res.status}).`);
        }

        const rev = pick(/"client_revision":(\d+)/);
        return {
            headers: {
                'User-Agent': USER_AGENT,
                Origin: ORIGIN,
                Referer: PAGE_URL,
                Cookie: (res.headers['set-cookie'] || []).map((c) => c.split(';')[0]).join('; '),
            },
            lsd,
            params: {
                av: '0',
                __user: '0',
                __a: '1',
                __req: '1',
                __hs: pick(/"haste_session":"([^"]+)"/),
                dpr: '1',
                __ccg: 'GOOD',
                __rev: rev,
                __hsi: pick(/"hsi":"(\d+)"/),
                lsd,
                jazoest: `2${[...lsd].reduce((sum, ch) => sum + ch.charCodeAt(0), 0)}`,
                __spin_r: rev,
                __spin_b: 'trunk',
                __spin_t: pick(/"__spin_t":(\d+)/),
            },
        };
    }

    async function graphql(session, [name, docId], input) {
        const res = await request({
            method: 'POST',
            url: `${ORIGIN}/api/graphql/`,
            headers: {
                ...session.headers,
                'Content-Type': 'application/x-www-form-urlencoded',
                'X-FB-LSD': session.lsd,
                'X-FB-Friendly-Name': name,
                'Sec-Fetch-Site': 'same-origin',
                'Sec-Fetch-Mode': 'cors',
                'Sec-Fetch-Dest': 'empty',
            },
            data: new URLSearchParams({
                ...session.params,
                fb_api_caller_class: 'RelayModern',
                fb_api_req_friendly_name: name,
                server_timestamps: 'true',
                variables: JSON.stringify({ input }),
                doc_id: docId,
            }).toString(),
        });

        const json = parseBody(res.data);
        const payload = Object.values(json?.data ?? {})[0];
        if (!payload) {
            throw upstreamError(
                json?.errors?.[0]?.code ?? json?.error,
                `Meta menolak permintaan, HTTP ${res.status}`
            );
        }
        return payload;
    }

    async function uploadFile(session, file, { name, mime }) {
        const upload = await graphql(session, OPERATIONS.createUpload, {
            file_name: name,
            file_size: file.size,
            mime_type: mime,
        });

        const res = await request({
            method: 'POST',
            url: `${UPLOAD_URL}/${upload.upload_session_id}`,
            timeout: 300000,
            maxBodyLength: Infinity,
            headers: {
                ...session.headers,
                Authorization: `OAuth ${upload.upload_token}`,
                'Content-Type': 'application/octet-stream',
                'X-Entity-Name': encodeURIComponent(name),
                'X-Entity-Type': mime,
                'X-Entity-Length': String(file.size),
                Offset: '0',
            },
            data: file.buffer,
        });

        const token = parseBody(res.data)?.completion_token;
        if (!token) {
            if (res.status === 429) throw upstreamError(1675049);
            if (res.status === 503) throw upstreamError(1675048);
            throw fail(502, `Upload ke Meta gagal (HTTP ${res.status}).`);
        }

        return graphql(session, OPERATIONS.finalizeUpload, {
            upload_completion_token: { sensitive_string_value: token },
        });
    }

    async function analyze(session, input) {
        const deadline = Date.now() + POLL_TIMEOUT;
        while (true) {
            const { analysis } = await graphql(session, OPERATIONS.analyze, input);
            if (!analysis)
                throw fail(
                    502,
                    'Meta tidak mengembalikan hasil analisis. Pastikan konten publik dan link mengarah langsung ke satu postingan.'
                );
            if (analysis.status !== 'PENDING') return analysis;
            if (Date.now() + POLL_INTERVAL > deadline)
                throw fail(504, 'Timeout menunggu hasil analisis Meta.');
            await sleep(POLL_INTERVAL);
        }
    }

    function format(analysis) {
        const known = ANALYSIS_ERRORS[analysis.error_message];
        if (known) throw fail(...known);
        if (!analysis.assessment) {
            throw fail(
                502,
                analysis.error_message ||
                    `Konten tidak bisa diperiksa Meta (status ${analysis.status}).`
            );
        }
        return {
            assessment: analysis.assessment,
            aiSignalsFound: analysis.assessment !== 'NO_AI_SIGNALS_FOUND',
            summary: SUMMARY[analysis.assessment] ?? null,
            mediaKind: analysis.media_kind,
            previewImageUrl: analysis.preview_image_url ?? null,
            signals: {
                c2pa: analysis.c2pa ?? null,
                invisibleWatermark: analysis.invisible_watermark ?? null,
                iptc: analysis.iptc ?? null,
                audio: analysis.audio_signals ?? null,
                textWatermark: analysis.text_watermark ?? null,
            },
        };
    }

    const mediaInput = (media) => ({
        uploaded_media: {
            id: media.uploaded_media_id,
            upload_session_id: { sensitive_string_value: media.upload_session_id },
        },
    });

    return {
        async checkUrl(url) {
            if (!/^https?:\/\//i.test(url) || !URL.canParse(url)) {
                throw fail(400, 'Parameter "url" harus berupa link http(s) yang valid.');
            }
            logger.info('cek url', 'AI-CHECK');
            const session = await openSession();
            return format(await analyze(session, { url }));
        },

        async checkText(text) {
            const words = countWords(text);
            if (words < MIN_WORDS) {
                throw fail(
                    400,
                    `Teks minimal ${MIN_WORDS} kata agar bisa diperiksa (sekarang ${words} kata).`
                );
            }
            logger.info(`cek teks ${words} kata`, 'AI-CHECK');
            const session = await openSession();
            const media = await graphql(session, OPERATIONS.saveText, {
                text: { sensitive_string_value: text },
            });
            return format(await analyze(session, mediaInput(media)));
        },

        async checkFile(file) {
            const meta = describeFile(file);
            logger.info(`cek file ${file.size} byte`, 'AI-CHECK');
            const session = await openSession();
            return format(
                await analyze(session, mediaInput(await uploadFile(session, file, meta)))
            );
        },
    };
}
