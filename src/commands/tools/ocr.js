import { downloadMediaBuffer } from '../../wa/helpers.js';
import { settings } from '../../config/settings.js';

import { env } from '../../config/env.js';
const BASE = (env.AI_AGENT_BASE_URL || '').replace(/\/+$/, '');
const KEY = env.AI_AGENT_API_KEY;
const MODEL = env.AI_AGENT_MODEL;

const SYSTEM_PROMPT =
    'You are a strict OCR engine. Transcribe ONLY the exact visible text in the image, verbatim, preserving line breaks and punctuation. Do not add greetings, commentary, explanation, markdown fences, or any extra characters. If there is no text, return an empty response.';

export default {
    name: 'read',
    aliases: ['ocr'],
    description: 'Extract text from image (OCR)',
    category: 'Tools',
    execute: async (sock, m, args) => {
        const isQuoted = !!m.quoted;
        const msg = isQuoted ? m.quoted : m.msg;
        const mime = msg.mimetype || '';
        const mtype = isQuoted ? m.quoted.mtype : m.mtype;
        const isImage = /image/.test(mime) || /imageMessage/.test(mtype);

        if (!isImage) {
            return m.reply(
                `Please reply to an image or send an image with caption ${settings.prefix}read to extract text.`
            );
        }

        if (!KEY || !BASE) {
            return m.reply('AI_AGENT_API_KEY / AI_AGENT_BASE_URL belum diset di .env');
        }

        await m.react('⏳');

        try {
            const buffer = await downloadMediaBuffer(msg, 'image', sock);

            const mimeType = mime || 'image/jpeg';
            const imageBase64 = buffer.toString('base64');

            const res = await fetch(`${BASE}/messages`, {
                method: 'POST',
                headers: {
                    'x-api-key': KEY,
                    'anthropic-version': '2023-06-01',
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    model: MODEL,
                    max_tokens: 4096,
                    temperature: 0,
                    system: SYSTEM_PROMPT,
                    messages: [
                        {
                            role: 'user',
                            content: [
                                {
                                    type: 'image',
                                    source: { type: 'base64', media_type: mimeType, data: imageBase64 },
                                },
                                {
                                    type: 'text',
                                    text: 'Salin seluruh teks yang terlihat pada gambar ini persis apa adanya.',
                                },
                            ],
                        },
                    ],
                }),
            });

            if (!res.ok) {
                const errBody = await res.text();
                throw new Error(`API ${res.status}: ${errBody.slice(0, 300)}`);
            }

            const json = await res.json();
            const out = (json?.content || [])
                .filter((c) => c.type === 'text')
                .map((c) => c.text)
                .join('')
                .trim();

            await m.reply(out || 'Tidak ada teks terdeteksi.');
            await m.react('✅');
        } catch (error) {
            console.error('OCR Error:', error);
            await m.react('❌');
            await m.reply(`Error: ${error.message || 'Failed to read text'}`);
        }
    },
};
