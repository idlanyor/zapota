import fs from 'node:fs';
import { jadibotService, JADIBOT, normalizeNumber } from '../../services/jadibotService.js';
import { subBotBannerPath } from '../../lib/botProfile.js';
import { reply, decodeBase64Data } from '../http.js';

/** The web client's request timeout is 15 s; a slower code shows up when it polls `me`. */
const PAIR_WAIT_MS = 10_000;

const PAIR_ERRORS = {
    running: 'Bot kamu sudah aktif.',
    busy: 'Kode pairing sedang dibuat, tunggu sebentar.',
    full: 'Slot Jadibot Free sedang penuh. Coba lagi nanti atau ambil Premium.',
    no_code: 'Gagal mendapat kode pairing dari WhatsApp. Coba lagi sebentar lagi.',
};

const withPhone =
    (fn) =>
    async ({ body }) => {
        const input = await body();
        if (!input.phoneNumber) return reply(400, { ok: false, error: 'phoneNumber is required' });
        return fn(input.phoneNumber, input);
    };

/** Service errors here are messages for the user, not server faults. */
const change = (fn) =>
    withPhone(async (phone, input) => {
        try {
            return reply(200, { ok: true, data: (await fn(phone, input)) ?? null });
        } catch (err) {
            return reply(400, { ok: false, error: err.message });
        }
    });

/**
 * These routes act on whatever `phoneNumber` they are given: the web client
 * must send the number of the logged-in user, never one from the browser.
 */
export default [
    {
        method: 'POST',
        path: '/api/webhook/jadibot/start',
        handler: withPhone(async (phone) =>
            reply(200, { ok: true, data: await jadibotService.startSession(phone) })
        ),
    },
    {
        method: 'GET',
        path: '/api/webhook/jadibot/sessions',
        handler: async () => reply(200, { ok: true, data: jadibotService.listSessions() }),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/stop',
        handler: withPhone(async (phone) => {
            const result = await jadibotService.stopSession(phone);
            return reply(200, { ok: result.success, data: result });
        }),
    },
    {
        method: 'GET',
        path: '/api/webhook/jadibot/me',
        handler: async ({ query }) => {
            const number = normalizeNumber(query.phoneNumber);
            if (!number) return reply(400, { ok: false, error: 'phoneNumber is required' });
            const bot = await jadibotService.describe(number);
            return reply(200, {
                ok: true,
                data: {
                    bot,
                    pairingCode: jadibotService.sessions.get(number)?.pairingCode ?? null,
                    replies: await jadibotService.listReplies(number),
                    hasBanner: fs.existsSync(subBotBannerPath(number)),
                    plans: JADIBOT.PLANS,
                    maxReplies: JADIBOT.MAX_REPLIES,
                },
            });
        },
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/pair',
        handler: withPhone(async (phone) => {
            const number = normalizeNumber(phone);
            const pairing = jadibotService.requestPairing({
                number,
                ownerJid: `${number}@s.whatsapp.net`,
            });
            let timer;
            const result = await Promise.race([
                pairing,
                new Promise((resolve) => {
                    timer = setTimeout(resolve, PAIR_WAIT_MS, { ok: true, code: null });
                }),
            ]).finally(() => clearTimeout(timer));
            pairing.catch(() => {});
            return result.ok
                ? reply(200, { ok: true, data: { code: result.code } })
                : reply(409, { ok: false, error: PAIR_ERRORS[result.reason] });
        }),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/order',
        handler: change((phone, { days }) => {
            const number = normalizeNumber(phone);
            return jadibotService.createOrder({
                number,
                ownerJid: `${number}@s.whatsapp.net`,
                days: Number(days),
            });
        }),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/name',
        handler: change((phone, { botName }) => jadibotService.setName(phone, botName)),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/prefix',
        handler: change((phone, { prefix }) => jadibotService.setPrefix(phone, prefix)),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/groups',
        handler: change((phone) => jadibotService.listGroups(phone)),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/group',
        handler: change((phone, { jid, settings }) =>
            jadibotService.setGroup(phone, jid, settings)
        ),
    },
    {
        // `image`: base64, or empty to restore the default banner.
        method: 'POST',
        path: '/api/webhook/jadibot/banner',
        handler: change((phone, { image }) =>
            jadibotService.setBanner(phone, image ? decodeBase64Data(image) : null)
        ),
    },
    {
        method: 'POST',
        path: '/api/webhook/jadibot/reply',
        handler: change((phone, { keyword, reply: text }) =>
            jadibotService.setReply(phone, keyword, text)
        ),
    },
];
