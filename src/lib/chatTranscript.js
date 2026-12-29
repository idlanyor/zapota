const MEDIA_LABELS = {
    imageMessage: '[gambar]',
    videoMessage: '[video]',
    audioMessage: '[audio]',
    documentMessage: '[dokumen]',
};
const MAX_TEXT = 500;
const REVOKE = 0;
const MAX_LINKS = 3;
const URL_PATTERN = /https?:\/\/[^\s()<>"'`]+/g;
// API keys and tokens: a short prefix, then 20+ characters with at least one digit.
const SECRET_PATTERN = /\b[a-z]{2,10}[-_](?=[\w-]*\d)[\w-]{20,}/gi;
// Invisible characters some people put in their names (Hangul fillers, bidi controls).
const INVISIBLE = /[\p{Cc}\p{Cf}\u115F\u1160\u3164\uFFA0]+/gu;
const CITATION = /\s*\[(#\d+(?:[\s,]*#\d+)*)\]/g;

const timeFormat = new Intl.DateTimeFormat('id-ID', {
    timeZone: 'Asia/Jakarta',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
});

export const formatTime = (ms) => timeFormat.format(ms);

const oneLine = (text, max) => text.replace(/\s+/g, ' ').trim().slice(0, max);

const messageText = (message) => {
    if (!message) return '';
    const media = Object.keys(MEDIA_LABELS).find((type) => message[type]);
    const text =
        message.conversation ||
        message.extendedTextMessage?.text ||
        (media && message[media].caption) ||
        '';
    return [MEDIA_LABELS[media], text].filter(Boolean).join(' ');
};

const quotedText = (message) => {
    const content = Object.values(message).find((value) => value?.contextInfo?.quotedMessage);
    return messageText(content?.contextInfo.quotedMessage);
};

/**
 * Turn `sock.chatHistory()` entries into `{ line, time, links }`, one per message.
 * Lines are numbered (#1, #2, ...) so an AI can cite them; see `resolveCitations`.
 * Messages deleted for everyone, stickers and reactions are left out.
 */
export const buildTranscript = (entries) => {
    const deleted = new Set(
        entries
            .filter(
                ({ message }) =>
                    message.protocolMessage?.key?.id && message.protocolMessage.type === REVOKE
            )
            .map(({ message }) => message.protocolMessage.key.id)
    );
    let number = 0;
    return entries.flatMap(({ id, fromMe, sender, name, timestampMs, message }) => {
        const fullText = messageText(message);
        const text = oneLine(fullText.replace(SECRET_PATTERN, '[kunci disensor]'), MAX_TEXT);
        if (!text || deleted.has(id)) return [];
        const who = fromMe
            ? 'Bot'
            : oneLine((name || '').replace(INVISIBLE, ' '), 40) ||
              `Anggota ${sender.split('@')[0].slice(-4)}`;
        const quoted = oneLine(quotedText(message).replace(SECRET_PATTERN, '[kunci disensor]'), 80);
        const reply = quoted ? ` (membalas "${quoted}")` : '';
        const time = formatTime(timestampMs);
        const links = (fullText.match(URL_PATTERN) || []).map((url) =>
            url.replace(/[.,;:!?*_~\]]+$/, '')
        );
        return [
            {
                line: `#${++number} [${time}] ${who}${reply}: ${text}`,
                time,
                links: [...new Set(links)].slice(0, MAX_LINKS),
            },
        ];
    });
};

/**
 * Replace `[#3, #5]` with the messages' times, plus a source chip for each link in
 * them. The date is only shown for messages from before the last day.
 */
export const resolveCitations = (answer, messages) => {
    const lastDay = messages.at(-1)?.time.split(', ')[0];
    return answer.replace(CITATION, (_, numbers) => {
        const cited = [...new Set(numbers.match(/\d+/g))]
            .map((n) => messages[Number(n) - 1])
            .filter(Boolean);
        if (!cited.length) return '';
        const links = [...new Set(cited.flatMap((message) => message.links))];
        return [
            ` _(${[...new Set(cited.map(({ time }) => time.replace(`${lastDay}, `, '')))].join('; ')})_`,
            ...links.map((url) => `[sumber](${url})`),
        ].join(' ');
    });
};
