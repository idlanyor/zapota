import { createCanvas } from 'canvas';
import hljs from 'highlight.js';
import { settings } from '../../config/settings.js';
import logger from '../../utils/logger.js';

const COLORS = {
    keyword: '#ff79c6', built_in: '#8be9fd', type: '#8be9fd', literal: '#bd93f9', number: '#bd93f9',
    string: '#f1fa8c', regexp: '#f1fa8c', comment: '#6272a4', title: '#50fa7b', function: '#50fa7b',
    attr: '#50fa7b', attribute: '#50fa7b', name: '#ff79c6', tag: '#ff79c6', variable: '#ffb86c',
    params: '#ffb86c', meta: '#ff79c6', property: '#8be9fd',
};
const unesc = (t) => t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#x27;/g, "'").replace(/&amp;/g, '&');

// hljs HTML -> lines of {t, c} segments
function tokenize(code, lang) {
    let html;
    try {
        html = lang ? hljs.highlight(code, { language: lang }).value : hljs.highlightAuto(code).value;
    } catch {
        html = hljs.highlightAuto(code).value;
    }
    const lines = [[]];
    const stack = [];
    for (const part of html.split(/(<span class="[^"]*">|<\/span>)/)) {
        const open = part.match(/^<span class="hljs-([^" ]+)/);
        if (open) stack.push(COLORS[open[1].split('_')[0]] || COLORS[open[1]] || null);
        else if (part === '</span>') stack.pop();
        else if (part) {
            const c = [...stack].reverse().find(Boolean) || '#f8f8f2';
            unesc(part).split('\n').forEach((t, i) => {
                if (i) lines.push([]);
                if (t) lines.at(-1).push({ t, c });
            });
        }
    }
    return lines;
}

const wrap = (line, max) => {
    const out = [[]];
    let n = 0;
    for (let { t, c } of line) {
        while (t) {
            if (n === max) (out.push([]), (n = 0));
            const piece = t.slice(0, max - n);
            out.at(-1).push({ t: piece, c });
            n += piece.length;
            t = t.slice(piece.length);
        }
    }
    return out;
};

function renderCarbon(code, bg, lang) {
    const font = '15px "DejaVu Sans Mono", monospace';
    const lh = 23, pad = 48, inner = 24, top = 44, maxCols = 90, scale = 2;
    const lines = tokenize(code.replace(/\t/g, '    '), lang).flatMap((l) => wrap(l, maxCols));
    const probe = createCanvas(1, 1).getContext('2d');
    probe.font = font;
    const textW = Math.max(...lines.map((l) => probe.measureText(l.map((x) => x.t).join('')).width), 120);
    const w = Math.ceil(textW + inner * 2 + pad * 2);
    const h = Math.ceil(top + lines.length * lh + inner + pad * 2 - 10);
    const canvas = createCanvas(w * scale, h * scale);
    const ctx = canvas.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, w, h);
    const x = pad, y = pad, cw = w - pad * 2, ch = h - pad * 2;
    ctx.shadowColor = 'rgba(0,0,0,.5)';
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = '#282a36';
    ctx.beginPath();
    ctx.roundRect(x, y, cw, ch, 10);
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ['#ff5f56', '#ffbd2e', '#27c93f'].forEach((c, i) => {
        ctx.fillStyle = c;
        ctx.beginPath();
        ctx.arc(x + 20 + i * 20, y + 20, 6, 0, Math.PI * 2);
        ctx.fill();
    });
    ctx.font = font;
    ctx.textBaseline = 'top';
    lines.forEach((l, i) => {
        let cx = x + inner;
        for (const { t, c } of l) {
            ctx.fillStyle = c;
            ctx.fillText(t, cx, y + top + i * lh);
            cx += ctx.measureText(t).width;
        }
    });
    return canvas.toBuffer('image/png');
}

export default {
    name: 'carbon',
    aliases: ['carbonize', 'codeimg'],
    description: 'Create a beautiful image of your code using Carbon',
    category: 'Tools',
    execute: async (sock, m, args, text) => {
        if (!text && !m.quoted?.text) {
            return sock.sendMessage(
                m.chat,
                {
                    text: `Please provide the code or reply to a message.
Example: ${settings.prefix}carbon logger.info("Hello World")

Optional flags:
--lang <language>
--bg <color>`,
                },
                { quoted: m }
            );
        }

        let code = m.quoted ? m.quoted.text : m.body.slice(m.arg[0].length).trim();
        let bg = '#abb8c3';
        let lang;
        const langMatch = code.match(/(?:^|\s)--lang\s+(\S+)/);
        if (langMatch) {
            lang = langMatch[1];
            code = code.replace(langMatch[0], '').trim();
        }

        const bgMatch = code.match(/(?:^|\s)--bg\s+(\S+)/);
        if (bgMatch) {
            bg = bgMatch[1];
            code = code.replace(bgMatch[0], '').trim();
        }

        if (!code) {
            return m.reply('No code found to carbonize.');
        }

        await m.react('⏳');

        try {
            const buffer = renderCarbon(code, bg, hljs.getLanguage(lang || '') ? lang : undefined);

            await sock.sendMessage(
                m.chat,
                {
                    image: buffer,
                    caption: 'Carbonized Code',
                },
                { quoted: m }
            );
            await m.react('✅');
        } catch (error) {
            logger.error('Error in carbon command:', error);
            await m.react('❌');
            await m.reply(`Failed to generate Carbon image.
Error: ${error.message}`);
        }
    },
};
