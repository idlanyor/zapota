import {
    colored,
    tokens,
    rainbow,
    progressBar,
    table as richTable,
    sendRich,
} from './richBuilder.js';
import { buildAiRichMessage } from './aiRich.js';

const point = { latitude: -6.1754, longitude: 106.8272 };
const native = {
    color: {
        messageType: 5,
        codeMetadata: {
            codeLanguage: 'javascript',
            codeBlocks: [
                '0  Default',
                '1  Keyword',
                '2  Method',
                '3  String',
                '4  Number',
                '5  Comment',
            ].map((label, highlightType) => ({ highlightType, codeContent: label + '\n' })),
        },
    },
    code: {
        messageType: 5,
        codeMetadata: {
            codeLanguage: 'javascript',
            codeBlocks: [
                { highlightType: 2, codeContent: 'console.log' },
                { highlightType: 0, codeContent: '(' },
                { highlightType: 3, codeContent: '"Halo Zapo!"' },
                { highlightType: 0, codeContent: ');' },
            ],
        },
    },
};

native.mix = [
    {
        messageType: 4,
        tableMetadata: {
            title: 'Harga pesanan',
            rows: [
                { items: ['Menu', 'Jumlah', 'Harga satuan'], isHeading: true },
                { items: ['Kopi', '2', 'Rp15.000'] },
                { items: ['Teh', '1', 'Rp8.000'] },
            ],
        },
    },
    {
        messageType: 5,
        codeMetadata: {
            codeLanguage: 'javascript',
            codeBlocks: [{ highlightType: 0, codeContent: 'const total = 2 * 15000 + 8000;' }],
        },
    },
    { messageType: 2, messageText: 'Total pesanan Rp38.000' },
];

const scores = [
    ['Orion', 86],
    ['Vega', 72],
    ['Luna', 54],
];
const table = [
    '| Tim | Poin |',
    '| --- | --- |',
    ...scores.map(([name, n]) => `| ${name} | ${n} |`),
].join('\n');
const unified = {
    table,
    citation:
        'Belajar JavaScript [1](https://developer.mozilla.org/en-US/docs/Web/JavaScript) dan CSS [2](https://developer.mozilla.org/en-US/docs/Web/CSS).',
    multi: [
        '**Liga Zapo · Hasil akhir**',
        table,
        '**Orion juara** dengan selisih 14 poin dari Vega.',
    ].join('\n\n'),
};
const canvas = {
    chart: `<small>LIGA ZAPO · DEMO</small><h2>Skor tim</h2>${scores
        .map(
            ([name, n]) =>
                `<p>${name}<b style="float:right">${n}</b></p><div><i style="width:${n}%"></i></div>`
        )
        .join('')}`,
    card: `<small>KUIS · 01</small><h2>Aku selalu bertambah, tapi tak pernah berkurang. Siapa aku?</h2>
        <details><summary>Buka jawaban</summary><p>Umurmu!</p></details>`,
};

const styled = {
    rich: () => [
        '⚡ KANATA BOT',
        rainbow('WELCOME BACK'),
        colored('Status: Online', 'string'),
        progressBar('HP', 85),
        progressBar('MP', 60, 'method'),
        richTable(
            ['Item', 'Harga'],
            [
                ['Potion', 500],
                ['Sword', 1500],
            ]
        ),
    ],
    rainbow: (text) => ['🌈 *Spektrum Zapo*', rainbow(text || 'KANATA ZAPO')],
    terminal: () => [
        '*KANATA OS* · simulasi',
        tokens(
            [3, 'guest@kanata'],
            [5, ' ~/demo '],
            [1, '$ '],
            [0, 'status\n'],
            [2, '[boot] '],
            [0, 'Loading modules  '],
            [4, '12/12\n'],
            [2, '[sync] '],
            [0, '██████████      '],
            [4, '100%\n'],
            [3, '[ OK ] '],
            [0, 'Session ready\n'],
            [1, '❯ '],
            [3, '▊']
        ),
    ],
    profile: () => [
        '*LYRA* · Penjaga Hutan\nProfil RPG contoh',
        tokens(
            [1, 'LV 24'],
            [5, '  /  '],
            [2, 'Ranger  ✦  A\n\n'],
            [0, 'HP  '],
            [3, '████████░░'],
            [4, '  840/1050\n'],
            [0, 'MP  '],
            [2, '██████░░░░'],
            [4, '  180/300\n'],
            [0, 'XP  '],
            [1, '███████░░░'],
            [4, '  700/1000\n\n'],
            [5, 'ATK '],
            [4, '148'],
            [5, '  DEF '],
            [4, '96'],
            [5, '  AGI '],
            [4, '121']
        ),
    ],
    receipt: () => [
        '*KEDAI KANATA* · Struk contoh #0042',
        native.mix[0],
        tokens(
            [0, 'Total     '],
            [4, 'Rp38.000\n'],
            [0, 'Tunai     '],
            [2, 'Rp50.000\n'],
            [5, '──────────────────\n'],
            [0, 'Kembali   '],
            [3, 'Rp12.000']
        ),
    ],
    dashboard: () => [
        '*Progres belajar* · simulasi',
        tokens(
            [2, 'JavaScript  '],
            [3, '████████░░'],
            [4, '  80%\n'],
            [1, 'CSS         '],
            [3, '██████░░░░'],
            [4, '  60%\n'],
            [5, 'Sisa modul  '],
            [4, '6']
        ),
    ],
};

const dashboard = [
    '**KANATA · Dashboard belajar**\nData contoh minggu ini',
    '| Materi | Selesai | Target |\n| --- | --- | --- |\n| JavaScript | 8 | 10 |\n| CSS | 6 | 10 |',
    unified.citation,
].join('\n\n');

const sendStyled = async (sock, m, mode, text) => {
    if (mode === 'dashboard') {
        const overview = buildAiRichMessage(dashboard, m);
        await sock.relayMessage(m.chat, overview.message, { messageId: overview.responseId });
    }
    const [title, ...parts] = styled[mode](text);
    return sendRich(sock, m, { title, content: parts });
};

export const sendRichDemo = async (sock, m, mode, text) => {
    if (Object.hasOwn(styled, mode)) return sendStyled(sock, m, mode, text);
    if (mode === 'map') {
        return sock.relayMessage(m.chat, {
            locationMessage: {
                degreesLatitude: point.latitude,
                degreesLongitude: point.longitude,
                name: 'Monumen Nasional (Monas)',
                address: 'Gambir, Jakarta Pusat',
                url: `https://www.google.com/maps/search/?api=1&query=${point.latitude},${point.longitude}`,
                isLive: false,
            },
        });
    }
    const { message, responseId } = buildAiRichMessage(
        Object.hasOwn(unified, mode) ? unified[mode] : `Demo Zapo · ${mode}`,
        m
    );
    const rich = message.botForwardedMessage.message.richResponseMessage;
    if (Object.hasOwn(native, mode)) {
        // Test the protobuf renderer independently of unified JSON.
        delete rich.unifiedResponse;
        rich.submessages = rich.submessages.concat(native[mode]);
    } else if (Object.hasOwn(canvas, mode)) {
        const payload = `<!doctype html><html lang="id"><meta name="viewport" content="width=device-width,initial-scale=1">
        <style>body{background:#10242b;color:#f4faf8;font:16px/1.45 system-ui;padding:20px}
        small,b{color:#78ebcb}div,i{display:block;background:#29434a;border-radius:8px;height:10px}
        i{background:#78ebcb}details{padding:14px;background:#29434a;border-radius:12px}
        summary{color:#78ebcb;cursor:pointer}</style><body>${canvas[mode]}</body></html>`;
        rich.unifiedResponse.data = Buffer.from(
            JSON.stringify({
                response_id: responseId,
                sections: [
                    {
                        view_model: {
                            __typename: 'GenAISingleLayoutViewModel',
                            primitive: {
                                __typename: 'GenAIaeacdsnwHtmlPrimitive',
                                payload,
                                trusted_sources: [],
                            },
                        },
                    },
                ],
            })
        );
    }
    return sock.relayMessage(m.chat, message, { messageId: responseId });
};

export const richDemoModes = [
    ...Object.keys(styled),
    ...Object.keys(unified),
    'map',
    ...Object.keys(native),
    ...Object.keys(canvas),
];
