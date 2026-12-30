import fs from 'fs';
import path from 'node:path';
import crypto from 'node:crypto';
import sharp from 'sharp';
import logger from '../utils/logger.js';
import { messageHandler } from '../handlers/messageHandler.js';
import { createTransport, subBotAuthFolder, subBotStorePath } from '../wa/client.js';
import { disconnectReason as DisconnectReason } from '../wa/reasons.js';
import { settings } from '../config/settings.js';
import { jadibotRepo } from '../database/repos/jadibotRepo.js';
import { jadibotOrderRepo } from '../database/repos/jadibotOrderRepo.js';
import { jadibotReplyRepo } from '../database/repos/jadibotReplyRepo.js';
import {
    getBotProfile,
    mainSocket,
    normalizeKeyword,
    registerSubBot,
    setSubBotSocketsGetter,
    subBotBannerPath,
} from '../lib/botProfile.js';
import { automaticBotFor } from '../lib/groupBots.js';
import { runAsBot } from '../lib/botContext.js';
import { isBotAdmin } from '../lib/groupRoles.js';
import { findGroup, updateGroup } from './settingsService.js';
import { decodeJid } from '../utils/serialize.js';
import { isYes } from './irengBilling.js';
import { generateDynamicQris } from './qrisService.js';
import { env } from '../config/env.js';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** Product rules for sub-bots (jadibot). */
export const JADIBOT = Object.freeze({
    PRICE: 15_000,
    PREMIUM_DAYS: 30,
    /** Premium price by number of days; php_client/landing.php reads the same file. */
    PLANS: Object.freeze(
        JSON.parse(fs.readFileSync(new URL('../config/jadibotPlans.json', import.meta.url), 'utf8'))
    ),
    ORDER_TTL_MS: HOUR,
    PAYMENT_CHECK_MS: 15_000,
    /** Payments are still looked up this long after an order expired, in case the gateway was down. */
    PAYMENT_GRACE_MS: DAY,
    MAX_REPLIES: 10,
    MAX_REPLY_LENGTH: 1000,
    MAX_NAME_LENGTH: 30,
    /** Unpaired sessions are cancelled after this long. */
    PAIRING_TIMEOUT_MS: 3 * MINUTE,
    /** How long `.jadibot` waits for WhatsApp to hand out a pairing code. */
    CODE_WAIT_MS: 45_000,
    /** Free sub-bots with no activity this long are stopped. */
    IDLE_MS: 7 * DAY,
    /** Premium owners are reminded this long before their period ends. */
    REMINDER_MS: 3 * DAY,
    /** Activity is written to the DB at most this often per sub-bot. */
    ACTIVITY_WRITE_MS: HOUR,
    MAINTENANCE_EVERY_MS: HOUR,
});

export const normalizeNumber = (value) => String(value ?? '').replace(/\D/g, '');

/** Symbols a sub-bot may use as its prefix; `@ * _ ~ \`` already mean something in WhatsApp. */
const PREFIX = /^[.!#$%&+\-/:;=?^|]$/;

/** Group settings a premium owner can change on the web, with what each accepts. */
const isBool = (v) => typeof v === 'boolean';
const isTime = (v) => /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
const isMessage = (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 500;
const GROUP_FIELDS = {
    antilink: isBool,
    antitoxic: isBool,
    welcome: isBool,
    left: isBool,
    autoOpen: isBool,
    autoClose: isBool,
    autoOpenTime: isTime,
    autoCloseTime: isTime,
    welcomeMsg: isMessage,
    leaveMsg: isMessage,
};
const GROUP_DEFAULTS = {
    autoOpenTime: '05:00',
    autoCloseTime: '22:00',
    welcomeMsg: 'Selamat datang @user di grup @group!',
    leaveMsg: 'Selamat tinggal @user, semoga tenang di sana!',
};
const groupSettings = (row) =>
    Object.fromEntries(
        Object.keys(GROUP_FIELDS).map((k) => [k, row?.[k] || (GROUP_DEFAULTS[k] ?? false)])
    );

const rupiah = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;

const formatDate = (date) =>
    date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });

const rmQuiet = (target) => {
    try {
        fs.rmSync(target, { recursive: true, force: true });
    } catch (err) {
        logger.error(`Jadibot cleanup failed for ${target}: ${err.message}`, 'JADIBOT');
    }
};

/** Every file a sub-bot session leaves on disk, for both transports. */
const sessionFiles = (number) => {
    const store = subBotStorePath(number);
    return [subBotAuthFolder(number), store, `${store}-wal`, `${store}-shm`];
};

/** Money received on our QRIS without a bill in the gateway (qris-api, docs/integrasi.md). */
const fetchPayments = async () => {
    const res = await fetch(
        `${env.QRIS_API_URL || 'http://127.0.0.1:3111'}/api/payments/unmatched`,
        {
            headers: { Authorization: `Bearer ${env.QRIS_API_KEY}` },
            signal: AbortSignal.timeout(10_000),
        }
    );
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return res.json();
};

export class JadibotService {
    /**
     * @param {object} [deps] overridable for tests
     */
    constructor({
        transportFactory = createTransport,
        repo = jadibotRepo,
        // Looked up on use: the message pipeline imports this module back.
        handleMessage = (...args) => messageHandler(...args),
        // Loaded on use: the handler imports the pipeline.
        handleParticipants = async (...args) =>
            (await import('../handlers/groupHandler.js')).groupParticipantsUpdate(...args),
        getMainSocket = mainSocket,
        removeSessionFiles = (number) => sessionFiles(number).forEach(rmQuiet),
        now = () => Date.now(),
        maxFree = () => settings.jadibotMax,
        maxPremium = () => settings.jadibotPremiumMax,
        reconnectDelayMs = 5000,
        getPayments = fetchPayments,
    } = {}) {
        /** @type {Map<string, object>} live sessions by number */
        this.sessions = new Map();
        this.io = null;
        this.deps = {
            transportFactory,
            repo,
            handleMessage,
            handleParticipants,
            getMainSocket,
            removeSessionFiles,
            now,
            maxFree,
            maxPremium,
            reconnectDelayMs,
            getPayments,
        };
        this.maintenanceTimer = null;
        this.paymentTimer = null;
        this.checkingPayments = false;
        this.gatewayDown = false;
        /** Numbers with a `.jadibot` request waiting for its code. */
        this.pairingInProgress = new Set();
    }

    setIo(io) {
        this.io = io;
    }

    emitUpdate(phoneNumber, update) {
        this.io?.emit('jadibot:update', { phoneNumber, ...update });
    }

    /** Message the sub-bot's owner through the main bot (best effort). */
    async notify(jid, text) {
        if (!jid) return;
        const sock = this.deps.getMainSocket();
        if (!sock) return;
        try {
            await sock.sendMessage(jid, { text });
        } catch (err) {
            logger.warn(`Jadibot notify ${jid} failed: ${err.message}`, 'JADIBOT');
        }
    }

    isRunning(number) {
        return this.sessions.get(normalizeNumber(number))?.status === 'open';
    }

    /* ------------------------------ pairing ------------------------------ */

    /**
     * `.jadibot`: start a session for `number` and wait for its pairing code.
     *
     * @param {{ number: string, ownerJid: string }} req
     * @returns {Promise<{ ok: true, code: string } |
     *   { ok: false, reason: 'running' | 'busy' | 'full' | 'no_code', max?: number }>}
     */
    async requestPairing({ number, ownerJid }) {
        const clean = normalizeNumber(number);
        if (this.isRunning(clean)) return { ok: false, reason: 'running' };
        if (this.pairingInProgress.has(clean)) return { ok: false, reason: 'busy' };
        this.pairingInProgress.add(clean);
        try {
            return await this.startPairing(clean, ownerJid);
        } finally {
            this.pairingInProgress.delete(clean);
        }
    }

    async startPairing(clean, ownerJid) {
        const { repo } = this.deps;

        const existing = await repo.findByNumber(clean);
        const isPremium = existing?.tier === 'premium';
        if (!isPremium) {
            const used = await repo.countFreeSlotsUsed();
            const ownSlot = existing && ['pending', 'active'].includes(existing.status) ? 1 : 0;
            const max = this.deps.maxFree();
            if (used - ownSlot >= max) return { ok: false, reason: 'full', max };
        }

        await repo.upsert({ number: clean }, { ownerJid, status: 'pending' });

        // Start from a clean slate: a half-finished earlier pairing must not linger.
        await this.closeSession(clean);
        this.deps.removeSessionFiles(clean);

        const session = await this.startSession(clean, { pairing: true, tier: existing?.tier });
        session.pairingTimer = setTimeout(
            () => this.cancelPairing(clean, session),
            JADIBOT.PAIRING_TIMEOUT_MS
        );
        session.pairingTimer.unref?.();

        try {
            const code = await session.codePromise;
            return { ok: true, code };
        } catch {
            await this.cancelPairing(clean, session, { notify: false });
            return { ok: false, reason: 'no_code' };
        }
    }

    /** Pairing window ran out (or no code came): drop the session and its files. */
    async cancelPairing(number, session, { notify = true } = {}) {
        if (this.sessions.get(number) !== session || session.status === 'open') return;
        logger.info(`Jadibot pairing expired: ${number}`, 'JADIBOT');
        await this.closeSession(number);
        this.deps.removeSessionFiles(number);
        const row = await this.deps.repo.findByNumber(number);
        if (row?.status === 'pending') {
            await this.deps.repo.update({ number }, { status: 'stopped' });
        }
        this.emitUpdate(number, { status: 'removed' });
        if (notify) {
            await this.notify(
                row?.ownerJid,
                '⌛ Waktu pairing Jadibot habis. Ketik *.jadibot pair* lagi untuk kode baru.'
            );
        }
    }

    /* ------------------------------ sessions ----------------------------- */

    /**
     * Connect a sub-bot session. Also used by the dashboard API and for
     * resuming at startup.
     *
     * @param {string} phoneNumber
     * @param {{ pairing?: boolean, tier?: 'free'|'premium' }} [opts]
     */
    async startSession(phoneNumber, { pairing = false, tier } = {}) {
        const number = normalizeNumber(phoneNumber);
        const { repo } = this.deps;
        const row = await repo.findByNumber(number);
        if (!row) await repo.create({ number, status: 'pending' });
        const effectiveTier = tier ?? row?.tier ?? 'free';

        const adapter = await this.deps.transportFactory({
            sessionId: number,
            pairingNumber: pairing ? number : undefined,
        });
        const sock = adapter.client;

        let resolveCode;
        let rejectCode;
        const codePromise = new Promise((resolve, reject) => {
            resolveCode = resolve;
            rejectCode = reject;
        });
        codePromise.catch(() => {});
        const codeTimer = pairing
            ? setTimeout(() => rejectCode(new Error('no pairing code')), JADIBOT.CODE_WAIT_MS)
            : null;
        codeTimer?.unref?.();

        const session = {
            sock,
            transport: adapter.transport,
            status: 'connecting',
            phoneNumber: number,
            qr: null,
            pairingCode: null,
            registered: Boolean(sock?.authState?.creds?.registered),
            reconnect: true,
            pairing,
            codePromise,
            pairingTimer: null,
            lastActivityWrite: 0,
        };
        this.sessions.set(number, session);

        registerSubBot(sock, {
            number,
            tier: effectiveTier,
            botName: row?.botName,
            prefix: row?.prefix,
            replies: await jadibotReplyRepo.list(number),
            onActivity: () => this.recordActivity(number),
        });

        const isCurrent = () => this.sessions.get(number) === session;
        const setStatus = (status) => {
            if (!status || !isCurrent()) return;
            session.status = status;
            this.emitUpdate(number, { status });
        };
        let baileysCodeRequested = false;
        const onQr = async (qr) => {
            if (!qr || !isCurrent()) return;
            session.qr = qr;
            this.emitUpdate(number, { qr });
            // Baileys has no pairing option at creation; ask once the socket is up.
            if (pairing && adapter.transport === 'baileys' && !baileysCodeRequested) {
                baileysCodeRequested = true;
                try {
                    onPairingCode(await sock.requestPairingCode(number));
                } catch (err) {
                    rejectCode(err);
                }
            }
        };
        const onPairingCode = (code) => {
            if (!code || !isCurrent()) return;
            session.pairingCode = code;
            clearTimeout(codeTimer);
            resolveCode(code);
            this.emitUpdate(number, { pairingCode: code });
        };
        const onOpen = async () => {
            if (!isCurrent()) return;
            const firstOpen = session.pairing && !session.registered;
            setStatus('open');
            session.registered = true;
            session.qr = null;
            session.pairingCode = null;
            clearTimeout(session.pairingTimer);
            clearTimeout(codeTimer);
            this.emitUpdate(number, { qr: null, pairingCode: null });
            logger.info(`Jadibot session opened: ${number}`, 'JADIBOT');

            const now = this.deps.now();
            const updated = await repo
                .updateOne({ number }, { status: 'active', lastActiveAt: now })
                .catch((err) => logger.error(err, 'Jadibot: failed to mark active'));
            if (firstOpen) await this.notify(updated?.ownerJid, connectedMessage(updated));
        };
        const onClose = async ({ statusCode, isLogout = false } = {}) => {
            if (!isCurrent()) return;
            setStatus('close');
            const loggedOut = isLogout || statusCode === DisconnectReason.loggedOut;
            logger.warn(
                `Jadibot session closed: ${number}. Status: ${statusCode ?? 'unknown'}`,
                'JADIBOT'
            );

            if (loggedOut && session.registered) {
                logger.error(`Jadibot logged out: ${number}. Purging session...`, 'JADIBOT');
                session.reconnect = false;
                this.sessions.delete(number);
                this.emitUpdate(number, { status: 'removed' });
                this.deps.removeSessionFiles(number);
                const stopped = await repo.updateOne({ number }, { status: 'stopped' });
                await this.notify(
                    stopped?.ownerJid,
                    '🔌 Jadibot kamu ter-logout dari WhatsApp dan sudah dihentikan.\nKetik *.jadibot pair* untuk menyambungkan lagi.'
                );
                return;
            }
            // zapo reconnects its own client; a Baileys socket is dead once closed.
            if (session.reconnect && adapter.transport === 'baileys') {
                setTimeout(() => {
                    if (isCurrent() && session.reconnect) {
                        this.startSession(number, {
                            pairing: session.pairing && !session.registered,
                        }).catch((err) => logger.error(err, 'Error reconnecting jadibot'));
                    }
                }, this.deps.reconnectDelayMs);
            }
        };
        const onMessage = async (chatUpdate) => {
            try {
                const message = chatUpdate?.messages?.[0] ?? chatUpdate;
                if (!message?.message) return;
                await this.deps.handleMessage(sock, message);
            } catch (err) {
                logger.error(err, 'Error in jadibot message handler');
            }
        };

        /** Welcome and goodbye messages, from the one bot responsible for that group. */
        const onParticipants = async (data) => {
            try {
                const profile = getBotProfile(sock);
                if (!isCurrent() || profile.tier !== 'premium') return;
                if ((await automaticBotFor(data.id)) !== sock) return;
                await runAsBot(profile, () => this.deps.handleParticipants(sock, data));
            } catch (err) {
                logger.error(err, 'Error in jadibot group event');
            }
        };

        if (sock.ev?.on) {
            if (adapter.saveCreds) sock.ev.on('creds.update', adapter.saveCreds);
            sock.ev.on('connection.update', (update) => {
                const { connection, lastDisconnect, qr, pairingCode, pairingError } = update;
                if (qr) onQr(qr);
                if (pairingCode) onPairingCode(pairingCode);
                if (pairingError) rejectCode(pairingError);
                if (connection === 'open') onOpen();
                else if (connection === 'close') {
                    onClose({ statusCode: lastDisconnect?.error?.output?.statusCode });
                } else if (connection) {
                    setStatus(connection);
                }
            });
            sock.ev.on('messages.upsert', onMessage);
            sock.ev.on('group-participants.update', onParticipants);
        }

        if (typeof adapter.connect === 'function') {
            await adapter.connect();
        }
        return session;
    }

    /** Disconnect a live session without logging out or touching its files. */
    async closeSession(number) {
        const session = this.sessions.get(number);
        if (!session) return;
        session.reconnect = false;
        clearTimeout(session.pairingTimer);
        this.sessions.delete(number);
        try {
            const result = session.sock.end?.() ?? session.sock.disconnect?.();
            if (result?.catch) result.catch(() => {});
        } catch {
            // Already closed: nothing left to do.
        }
    }

    /**
     * Stop a sub-bot for good: log out the linked device, delete its
     * credentials and mark it stopped (premium time is kept).
     */
    async stopSession(phoneNumber) {
        const number = normalizeNumber(phoneNumber);
        const session = this.sessions.get(number);
        logger.info(`Stopping jadibot session: ${number}`, 'JADIBOT');

        if (session) {
            session.reconnect = false;
            try {
                await session.sock.logout?.();
            } catch (err) {
                // Offline or already unlinked: the files are deleted below anyway.
                logger.warn(`Jadibot logout ${number} failed: ${err.message}`, 'JADIBOT');
            }
        }
        await this.closeSession(number);
        this.deps.removeSessionFiles(number);
        await this.deps.repo.update({ number }, { status: 'stopped' });
        this.emitUpdate(number, { status: 'removed' });
        return { success: true };
    }

    /* ------------------------------- premium ------------------------------ */

    /**
     * `.jadibot premium bayar`: pay from the wallet and extend premium.
     * @returns {ReturnType<typeof jadibotRepo.purchasePremium>}
     */
    async upgradePremium({ number, payerJid, days = JADIBOT.PREMIUM_DAYS }) {
        const clean = normalizeNumber(number);
        await this.assertPremiumSlot(clean);
        const result = await this.deps.repo.purchasePremium({
            number: clean,
            payerJid,
            price: JADIBOT.PLANS[days],
            days,
            now: this.deps.now(),
        });
        if (result.ok) this.setLiveTier(clean, 'premium');
        return result;
    }

    /**
     * Open (or reuse) a QRIS order. The owner gets a message to confirm by
     * replying "ya"; a trusted payment notification confirms it on its own.
     */
    async createOrder({ number, ownerJid, days }) {
        const clean = normalizeNumber(number);
        const price = JADIBOT.PLANS[days];
        if (!price) throw new Error('Paket tidak tersedia');
        const now = this.deps.now();

        let order = await jadibotOrderRepo.findOpen(clean, days, now);
        if (!order) {
            await this.assertPremiumSlot(clean);
            await this.ensureRecord(clean, ownerJid);
            order = await jadibotOrderRepo.create({
                reference: `JB-${crypto.randomBytes(4).toString('hex').toUpperCase()}`,
                number: clean,
                days,
                price,
                expiresAt: now + JADIBOT.ORDER_TTL_MS,
                now,
            });
            await this.askOwnerToConfirm(order);
        }
        return { ...order, qris: generateDynamicQris(order.amount) };
    }

    async askOwnerToConfirm(order) {
        try {
            const sent = await this.deps
                .getMainSocket()
                ?.sendMessage(decodeJid(settings.ownerNumber), {
                    text:
                        '*「 PESANAN JADIBOT PREMIUM 」* 💳\n\n' +
                        `🔖 ${order.reference}\n👤 ${order.number}\n📦 ${order.days} hari\n` +
                        `💰 *${rupiah(order.amount)}*\n\n` +
                        (env.QRIS_API_KEY
                            ? 'Aktif otomatis setelah dibayar. Kalau dana sudah masuk tapi belum aktif, '
                            : 'Kalau dana dengan nominal *persis* itu sudah masuk, ') +
                        '*balas pesan ini dengan "ya"*.',
                    title: 'JADIBOT',
                    footer: 'Kanata Bot',
                    interactiveButtons: [
                        {
                            name: 'quick_reply',
                            buttonParamsJson: JSON.stringify({
                                display_text: '✅ Dana sudah masuk',
                                id: `${settings.prefix}jadibot lunas ${order.reference}`,
                            }),
                        },
                    ],
                });
            if (sent?.key?.id) await jadibotOrderRepo.setMessageId(order.reference, sent.key.id);
        } catch (err) {
            logger.error(`Jadibot order ${order.reference}: owner not notified: ${err.message}`);
        }
    }

    /** Activate a paid order once. Null when it was already activated. */
    async settleOrder(reference) {
        const order = await jadibotOrderRepo.settle(reference, this.deps.now());
        if (!order) return null;
        this.setLiveTier(order.number, 'premium');
        const bot = await this.deps.repo.findByNumber(order.number);
        await this.notify(
            bot?.ownerJid,
            '✅ *Pembayaran diterima, Jadibot Premium aktif!*\n\n' +
                `Berlaku sampai: *${formatDate(order.premiumUntil)}*\n` +
                (this.isRunning(order.number)
                    ? 'Bot kamu sekarang bisa dipakai semua orang dan di grup.'
                    : 'Sambungkan bot kamu dengan *.jadibot pair*.')
        );
        return order;
    }

    /** Trusted payment notification: activate the open order with this exact amount. */
    async settleByAmount(amount) {
        const order = await jadibotOrderRepo.findPayable(
            amount,
            this.deps.now(),
            JADIBOT.ORDER_TTL_MS
        );
        return order && this.settleOrder(order.reference);
    }

    /** Ask the payment gateway for new money and activate the orders it pays. */
    async checkPayments() {
        if (this.checkingPayments) return;
        this.checkingPayments = true;
        try {
            const since = this.deps.now() - JADIBOT.PAYMENT_GRACE_MS;
            if (!(await jadibotOrderRepo.hasUnpaid(since))) return;
            for (const { amount, paidAt } of await this.deps.getPayments()) {
                const order = await jadibotOrderRepo.findPayable(
                    amount,
                    paidAt,
                    JADIBOT.ORDER_TTL_MS
                );
                const settled = order && (await this.settleOrder(order.reference));
                if (!settled) continue;
                logger.info(`Jadibot order ${order.reference} paid automatically`, 'JADIBOT');
                await this.notify(
                    decodeJid(settings.ownerNumber),
                    `✅ ${order.reference} lunas otomatis (${rupiah(amount)}). ` +
                        `Premium ${order.number} aktif sampai ${formatDate(settled.premiumUntil)}.`
                );
            }
            this.gatewayDown = false;
        } catch (err) {
            // Logged once per outage; the owner can still confirm by replying "ya".
            if (!this.gatewayDown) logger.error(`Jadibot payment check: ${err.message}`, 'JADIBOT');
            this.gatewayDown = true;
        } finally {
            this.checkingPayments = false;
        }
    }

    /** Owner replied "ya" to an order message. False when it is not about an order. */
    async handleOwnerReply(m) {
        if (!m.quoted?.id || !isYes(m.body)) return false;
        const order = await jadibotOrderRepo.findByMessageId(m.quoted.id);
        if (!order) return false;
        await m.reply(await this.confirmOrder(order.reference));
        return true;
    }

    /** The owner says this order is paid. Returns the answer to show them. */
    async confirmOrder(reference) {
        if (!(await jadibotOrderRepo.findByReference(reference)))
            return '❌ Kode pesanan tidak ditemukan.';
        const settled = await this.settleOrder(reference);
        return settled
            ? `✅ ${reference} lunas. Premium ${settled.number} aktif sampai ${formatDate(settled.premiumUntil)}.`
            : `ℹ️ ${reference} sudah dikonfirmasi sebelumnya.`;
    }

    /* ---------------------------- customization --------------------------- */

    liveProfile(number) {
        const session = this.sessions.get(number);
        return session ? getBotProfile(session.sock) : null;
    }

    /** Throws when premium is sold out; renewals always go through. */
    async assertPremiumSlot(number) {
        const bot = await this.deps.repo.findByNumber(number);
        if (bot?.tier === 'premium') return;
        if ((await this.deps.repo.countPremium()) >= this.deps.maxPremium()) {
            throw new Error('Slot Jadibot Premium sedang penuh. Coba lagi nanti');
        }
    }

    /** Throws unless this sub-bot is premium. */
    async requirePremium(number) {
        const clean = normalizeNumber(number);
        const bot = await this.deps.repo.findByNumber(clean);
        if (bot?.tier !== 'premium') throw new Error('Fitur ini khusus Jadibot Premium');
        return clean;
    }

    /** Set the sub-bot's own name; empty restores the default. */
    async setName(number, name) {
        const clean = await this.requirePremium(number);
        const botName =
            String(name ?? '')
                .replace(/\s+/g, ' ')
                .trim() || null;
        if (botName?.length > JADIBOT.MAX_NAME_LENGTH) {
            throw new Error(`Nama maksimal ${JADIBOT.MAX_NAME_LENGTH} karakter`);
        }
        await this.deps.repo.update({ number: clean }, { botName });
        const profile = this.liveProfile(clean);
        if (profile) profile.botName = botName;
        return botName;
    }

    /** Set the sub-bot's own command prefix; empty restores the default. */
    async setPrefix(number, value) {
        const clean = await this.requirePremium(number);
        const prefix = String(value ?? '').trim() || null;
        if (prefix && !PREFIX.test(prefix)) {
            throw new Error('Prefix harus satu simbol: . ! # $ % & + - / : ; = ? ^ |');
        }
        await this.deps.repo.update({ number: clean }, { prefix });
        const profile = this.liveProfile(clean);
        if (profile) profile.prefix = prefix;
        return prefix;
    }

    /** Socket of this premium sub-bot; throws when it is not connected. */
    async premiumSocket(number) {
        const clean = await this.requirePremium(number);
        if (!this.isRunning(clean)) throw new Error('Bot kamu sedang tidak tersambung');
        return this.sessions.get(clean).sock;
    }

    /** Groups where this sub-bot is an admin, with the settings its owner may change. */
    async listGroups(number) {
        const sock = await this.premiumSocket(number);
        const groups = Object.entries(await sock.groupFetchAllParticipating()).filter(([, g]) =>
            isBotAdmin(sock, g.participants || [])
        );
        return Promise.all(
            groups.map(async ([jid, g]) => ({
                jid,
                name: g.subject || jid,
                settings: groupSettings(await findGroup(jid)),
            }))
        );
    }

    /** Settings are shared by every bot in the group, so only a group admin's bot may change them. */
    async setGroup(number, jid, patch) {
        const sock = await this.premiumSocket(number);
        const group = await sock.groupMetadata(jid).catch(() => null);
        if (!group || !isBotAdmin(sock, group.participants || [])) {
            throw new Error('Bot kamu harus jadi admin di grup itu');
        }
        const entries = Object.entries(patch ?? {}).filter(([key]) =>
            Object.hasOwn(GROUP_FIELDS, key)
        );
        if (!entries.length || entries.some(([key, value]) => !GROUP_FIELDS[key](value))) {
            throw new Error(
                'Pengaturan grup tidak valid. Jam ditulis 05:00, pesan maksimal 500 huruf'
            );
        }
        return groupSettings(await updateGroup(jid, Object.fromEntries(entries)));
    }

    /** Sales and capacity overview for the owner. */
    async report() {
        const now = this.deps.now();
        const wib = new Date(now + 7 * HOUR);
        const month = Date.UTC(wib.getUTCFullYear(), wib.getUTCMonth(), 1) - 7 * HOUR;
        const { paid, open } = await jadibotOrderRepo.summary(month, now);
        const premium = await this.deps.repo.find({ tier: 'premium' });
        return {
            paid: paid.length,
            income: paid.reduce((sum, o) => sum + o.amount, 0),
            open,
            premium: premium.length,
            maxPremium: this.deps.maxPremium(),
            expiring: premium.filter((b) => b.premiumUntil.getTime() <= now + 7 * DAY),
            running: [...this.sessions.values()].filter((s) => s.status === 'open').length,
            memoryMb: Math.round(process.memoryUsage().rss / 1e6),
        };
    }

    /** Set the menu banner from an image buffer; null restores the default. */
    async setBanner(number, image) {
        const clean = await this.requirePremium(number);
        const file = subBotBannerPath(clean);
        if (!image) return rmQuiet(file);
        const jpeg = await sharp(image)
            .rotate()
            .flatten({ background: '#ffffff' })
            .resize(1200, 800, { fit: 'inside', withoutEnlargement: true })
            .jpeg({ quality: 84 })
            .toBuffer()
            .catch(() => {
                throw new Error('Gambar tidak bisa dibaca. Pakai JPG, PNG, atau WebP');
            });
        await fs.promises.mkdir(path.dirname(file), { recursive: true });
        await fs.promises.writeFile(file, jpeg);
    }

    /** Save an automatic reply; an empty `reply` deletes the keyword. */
    async setReply(number, keyword, reply) {
        const clean = await this.requirePremium(number);
        const key = normalizeKeyword(keyword);
        const text = String(reply ?? '').trim();
        if (!key || key.length > 50) throw new Error('Kata kunci harus 1-50 karakter');
        if (text.length > JADIBOT.MAX_REPLY_LENGTH) {
            throw new Error(`Balasan maksimal ${JADIBOT.MAX_REPLY_LENGTH} karakter`);
        }
        if (text) {
            const saved = await jadibotReplyRepo.list(clean);
            if (saved.length >= JADIBOT.MAX_REPLIES && !saved.some((r) => r.keyword === key)) {
                throw new Error(`Maksimal ${JADIBOT.MAX_REPLIES} auto-reply`);
            }
            await jadibotReplyRepo.save(clean, key, text);
        } else {
            await jadibotReplyRepo.remove(clean, key);
        }
        const profile = this.liveProfile(clean);
        if (profile && text) profile.replies.set(key, text);
        else profile?.replies.delete(key);
        return key;
    }

    listReplies(number) {
        return jadibotReplyRepo.list(normalizeNumber(number));
    }

    setLiveTier(number, tier) {
        const session = this.sessions.get(number);
        if (!session) return;
        const profile = getBotProfile(session.sock);
        if (profile.kind === 'sub') profile.tier = tier;
    }

    /* ---------------------------- housekeeping ---------------------------- */

    /** Called by the pipeline on each handled message; persisted at most hourly. */
    recordActivity(number) {
        const session = this.sessions.get(number);
        if (!session) return;
        const now = this.deps.now();
        if (now - session.lastActivityWrite < JADIBOT.ACTIVITY_WRITE_MS) return;
        session.lastActivityWrite = now;
        this.deps.repo
            .update({ number }, { lastActiveAt: now })
            .catch((err) => logger.warn(`Jadibot activity write failed: ${err.message}`));
    }

    /** Hourly: premium reminders and expiry, idle free sub-bots. */
    async runMaintenance() {
        const { repo } = this.deps;
        const now = this.deps.now();

        for (const bot of await repo.findPremiumDueForReminder(JADIBOT.REMINDER_MS, now)) {
            await repo.update({ number: bot.number }, { reminderSentAt: now });
            await this.notify(
                bot.ownerJid,
                `⏰ Jadibot Premium kamu berakhir *${formatDate(bot.premiumUntil)}*.\n` +
                    `Perpanjang lewat bot utama: *.jadibot premium* (${rupiah(JADIBOT.PRICE)}/${JADIBOT.PREMIUM_DAYS} hari).`
            );
        }

        for (const bot of await repo.findExpiredPremium(now)) {
            // Restart the idle clock so a just-downgraded bot is not stopped right away.
            await repo.update(
                { number: bot.number },
                { tier: 'free', reminderSentAt: null, lastActiveAt: now }
            );
            this.setLiveTier(bot.number, 'free');
            await this.notify(
                bot.ownerJid,
                bot.status === 'active'
                    ? '📉 Masa Jadibot Premium kamu sudah habis. Jadibot tetap jalan sebagai *Free* ' +
                          '(hanya merespon kamu sendiri di chat pribadi).\nPerpanjang: *.jadibot premium*'
                    : '📉 Masa Jadibot Premium kamu sudah habis.\nPerpanjang: *.jadibot premium*'
            );
        }

        for (const bot of await repo.findIdleFree(now - JADIBOT.IDLE_MS)) {
            await this.stopSession(bot.number);
            await this.notify(
                bot.ownerJid,
                '💤 Jadibot Free kamu dimatikan karena tidak dipakai selama 7 hari.\nKetik *.jadibot pair* untuk menyalakannya lagi.'
            );
        }
    }

    /** Stored record of one sub-bot plus whether it is connected right now. */
    async describe(number) {
        const clean = normalizeNumber(number);
        const row = await this.deps.repo.findByNumber(clean);
        if (!row) return null;
        return { ...row, live: this.sessions.get(clean)?.status ?? 'offline' };
    }

    /** Every sub-bot that is pending or active, with live status (owner view). */
    async listAll() {
        const rows = await this.deps.repo.find({}, { orderBy: 'createdAt' });
        return rows
            .filter((r) => r.status !== 'stopped' || this.sessions.has(r.number))
            .map((r) => ({ ...r, live: this.sessions.get(r.number)?.status ?? 'offline' }));
    }

    /** Make sure a record exists so premium can be bought before pairing. */
    async ensureRecord(number, ownerJid) {
        const clean = normalizeNumber(number);
        return (
            (await this.deps.repo.findByNumber(clean)) ??
            this.deps.repo.create({ number: clean, ownerJid, status: 'stopped' })
        );
    }

    listSessions() {
        return Array.from(this.sessions.values()).map((s) => ({
            phoneNumber: s.phoneNumber,
            status: s.status,
            tier: getBotProfile(s.sock).tier ?? 'free',
            qr: s.qr,
            pairingCode: s.pairingCode,
            registered: s.registered || s.sock?.authState?.creds?.registered || false,
        }));
    }

    /** Resume active sub-bots and start the hourly housekeeping. */
    async init() {
        const rows = await this.deps.repo.findActive();
        for (const row of rows) {
            logger.info(`Resuming jadibot session: ${row.number}`, 'JADIBOT');
            this.startSession(row.number).catch((err) =>
                logger.error(err, 'Error resuming jadibot session')
            );
        }
        if (!this.maintenanceTimer) {
            this.maintenanceTimer = setInterval(
                () =>
                    this.runMaintenance().catch((err) =>
                        logger.error(err, 'Jadibot maintenance failed')
                    ),
                JADIBOT.MAINTENANCE_EVERY_MS
            );
            this.maintenanceTimer.unref?.();
        }
        if (env.QRIS_API_KEY && !this.paymentTimer) {
            this.paymentTimer = setInterval(() => this.checkPayments(), JADIBOT.PAYMENT_CHECK_MS);
            this.paymentTimer.unref?.();
        }
    }
}

const connectedMessage = (bot) => {
    const premium = bot?.tier === 'premium';
    return (
        '✅ *Jadibot tersambung!*\n\n' +
        `Paket: *${premium ? 'Premium' : 'Free'}*\n` +
        (premium
            ? `Aktif sampai: ${formatDate(bot.premiumUntil)}\n` +
              'Bot kamu merespon semua orang, di chat pribadi dan grup.\n'
            : 'Bot kamu hanya merespon *kamu sendiri* di chat pribadi.\n' +
              `Upgrade ke Premium (Rp${JADIBOT.PRICE.toLocaleString('id-ID')}/${JADIBOT.PREMIUM_DAYS} hari) ` +
              'agar bisa dipakai semua orang + fitur grup: *.jadibot premium*\n') +
        '\nCoba ketik *.menu* dari WhatsApp kamu.\n' +
        'Jadibot Free mati otomatis kalau tidak dipakai 7 hari.\n' +
        'Hentikan kapan saja: *.stopjadibot*'
    );
};

export const jadibotService = new JadibotService();
setSubBotSocketsGetter(() =>
    [...jadibotService.sessions.values()].filter((s) => s.status === 'open').map((s) => s.sock)
);
