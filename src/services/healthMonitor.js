/**
 * Tells the owner on WhatsApp when a service the bot depends on stops answering.
 * It cannot report its own outage while down, so it reports the gap once it is back.
 */
import fs from 'node:fs/promises';
import logger from '../utils/logger.js';
import { env } from '../config/env.js';
import { settings } from '../config/settings.js';
import { decodeJid } from '../utils/serialize.js';
import { mainSocket } from '../lib/botProfile.js';
import { WEB_URL } from './webAccount.js';

const EVERY_MS = 60_000;
/** Failures in a row before alerting, so a restart or a network blip stays quiet. */
const FAILURES = 3;
const GAP_MS = 5 * 60_000;
const HEARTBEAT = 'data/heartbeat';

const targets = () => [
    [
        'Kanata Core (login web dan keuangan)',
        `${env.KANATA_CORE_URL || 'http://127.0.0.1:8790'}/health`,
    ],
    ['Web dan dashboard', `${WEB_URL}/login.php`],
    ...(env.QRIS_API_KEY
        ? [['Pembayaran QRIS otomatis', `${env.QRIS_API_URL || 'http://127.0.0.1:3111'}/`]]
        : []),
];

const isUp = async (url) => {
    try {
        return (await fetch(url, { signal: AbortSignal.timeout(10_000) })).ok;
    } catch {
        return false;
    }
};

const notifyOwner = async (text) => {
    const sock = mainSocket();
    if (!sock) throw new Error('WhatsApp belum tersambung');
    await sock.sendMessage(decodeJid(settings.ownerNumber), { text });
};

export const createMonitor = ({
    getTargets = targets,
    check = isUp,
    notify = notifyOwner,
    heartbeatFile = HEARTBEAT,
    now = Date.now,
} = {}) => {
    /** name → { failures, alerted } */
    const state = new Map();

    const tick = async () => {
        await fs.writeFile(heartbeatFile, String(now()));
        await Promise.all(
            getTargets().map(async ([name, url]) => {
                const s = state.get(name) ?? { failures: 0, alerted: false };
                state.set(name, s);
                s.failures = (await check(url)) ? 0 : s.failures + 1;
                const down = s.failures >= FAILURES;
                if (down === s.alerted || (s.failures > 0 && !down)) return;
                await notify(
                    down
                        ? `🔴 *${name}* tidak menjawab selama ${FAILURES} menit. Cek servernya.`
                        : `🟢 *${name}* sudah normal lagi.`
                );
                // Only after a delivered message, so a failed alert is tried again.
                s.alerted = down;
            })
        );
    };

    const reportGap = async () => {
        const last = Number(await fs.readFile(heartbeatFile, 'utf8').catch(() => 0));
        const gap = last ? now() - last : 0;
        if (gap >= GAP_MS) {
            await notify(
                `🟠 Bot sempat mati sekitar ${Math.round(gap / 60_000)} menit, sekarang sudah hidup lagi.`
            );
        }
    };

    return { tick, reportGap };
};

export const startHealthMonitor = async () => {
    const monitor = createMonitor();
    const log = (err) => logger.warn(`Health monitor: ${err.message}`);
    await monitor.reportGap().catch(log);
    setInterval(() => monitor.tick().catch(log), EVERY_MS).unref();
};
