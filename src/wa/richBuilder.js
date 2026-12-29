import { buildAiRichMessage } from './aiRich.js';

/**
 * Example inside a plugin in src/commands/<category>/
 *
 * import { rainbow, colored, progressBar, table } from '../../wa/richBuilder.js';
 * await m.replyRich({
 *     title: 'Kanata',
 *     content: [rainbow('Welcome'), colored('Online', 'string'),
 *         progressBar('HP', 85), table(['Item', 'Harga'], [['Potion', 500]])],
 * });
 *
 * Rainbow uses at most 80 graphemes. Progress values are clamped to 0–100.
 * Only transports without relayMessage fall back to text. Relay errors propagate.
 */
const styles = ['default', 'keyword', 'method', 'string', 'number', 'comment'];

// WhatsApp selects the palette. Each pair represents one syntax token.
export const tokens = (...pairs) => ({
    messageType: 5,
    codeMetadata: {
        codeLanguage: 'javascript',
        codeBlocks: pairs.map(([style, text]) => {
            const highlightType = typeof style === 'number' ? style : styles.indexOf(style);
            if (!Number.isInteger(highlightType) || !styles[highlightType])
                throw new RangeError('Unknown highlight style');
            return { highlightType, codeContent: String(text) };
        }),
    },
});

export const colored = (text, style = 'default') => tokens([style, text]);

export const rainbow = (text) => {
    const letters = new Intl.Segmenter('id', { granularity: 'grapheme' });
    const pairs = [];
    for (const { segment } of letters.segment(String(text))) {
        if (pairs.length === 80) break;
        pairs.push([1 + (pairs.length % 5), segment]);
    }
    return tokens(...pairs);
};

export const progressBar = (label, percent, style = 'string') => {
    if (!Number.isFinite(percent)) throw new TypeError('Expected a numeric percentage');
    const value = Math.round(Math.max(0, Math.min(100, percent)));
    const filled = Math.round(value / 10);
    return tokens(
        ['default', label + ' '],
        [style, '█'.repeat(filled) + '░'.repeat(10 - filled)],
        ['number', ' ' + value + '%']
    );
};

export const table = (headers, rows, title = '') => {
    if (
        !Array.isArray(headers) ||
        !headers.length ||
        !Array.isArray(rows) ||
        rows.some((row) => !Array.isArray(row) || row.length !== headers.length)
    ) {
        throw new TypeError('Each row must match the table headers');
    }
    return {
        messageType: 4,
        tableMetadata: {
            title,
            rows: [headers, ...rows].map((row, i) => ({
                items: row.map(String),
                isHeading: i === 0,
            })),
        },
    };
};

const plain = (part) => {
    if (part.messageType === 2) return part.messageText;
    if (part.messageType === 5)
        return part.codeMetadata.codeBlocks.map((b) => b.codeContent).join('');
    const { title, rows } = part.tableMetadata;
    return [title, ...rows.map((row) => row.items.join(' | '))].filter(Boolean).join('\n');
};

export const sendRich = async (sock, m, { title = '', content = [] }) => {
    const parts = [title, ...content]
        .filter((part) => part !== '')
        .map((part) => {
            if (typeof part === 'string') return { messageType: 2, messageText: part };
            if (![2, 4, 5].includes(part?.messageType))
                throw new TypeError('Expected text or a richBuilder component');
            return part;
        });
    if (!parts.length) throw new TypeError('Empty rich message');
    if (typeof sock.relayMessage !== 'function') return m.reply(parts.map(plain).join('\n'));
    const { message, responseId } = buildAiRichMessage(
        '',
        m.mtype === 'pollUpdateMessage' ? undefined : m
    );
    const rich = message.botForwardedMessage.message.richResponseMessage;
    delete rich.unifiedResponse;
    rich.submessages = parts;
    return sock.relayMessage(m.chat, message, { messageId: responseId });
};
