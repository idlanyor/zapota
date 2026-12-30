import { groupRepo } from '../database/repos/groupRepo.js';
import logger from '../utils/logger.js';
import { automaticBotFor } from './groupBots.js';

const TIMEZONE = 'Asia/Jakarta';
let groupTask = null;

const nowInJakarta = () => {
    const now = new Date();
    const time = now.toLocaleTimeString('en-GB', {
        timeZone: TIMEZONE,
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
    });
    const stamp = now.toLocaleString('sv-SE', {
        timeZone: TIMEZONE,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
    });
    return { time, stamp };
};

const applyGroupState = async (sock, group, type, desiredState, stamp) => {
    const key = type === 'open' ? 'lastAutoOpenAt' : 'lastAutoCloseAt';
    if (group[key] === stamp) return;

    try {
        await sock.groupSettingUpdate(group.jid, desiredState);
        group[key] = stamp;
        await groupRepo.save(group);
        logger.info(`[GROUP-SCHEDULER] ${type.toUpperCase()} executed for ${group.jid}`);
    } catch (err) {
        const reason = err?.message || String(err);
        logger.error(`[GROUP-SCHEDULER] ${type.toUpperCase()} failed for ${group.jid}: ${reason}`);
        if (/not-authorized/i.test(reason)) {
            try {
                await sock.sendMessage(group.jid, {
                    text: `⚠️ Auto ${type} gagal dijalankan karena bot *bukan admin* di grup ini.\n\nJadikan bot sebagai admin agar fitur jadwal open/close otomatis berfungsi.`,
                });
            } catch {
                /* grup announcement-mode / bot tidak bisa kirim → log sudah mencatat */
            }
        }
    }
};

/** Apply every schedule due at `now`, each through the bot that is in that group. */
export const runDueSchedules = async (mainSock, now = nowInJakarta()) => {
    for (const group of await groupRepo.findWithAutoSchedule()) {
        const open = group.autoOpen && group.autoOpenTime === now.time;
        const close = group.autoClose && group.autoCloseTime === now.time;
        if (!open && !close) continue;
        const sock = (await automaticBotFor(group.jid)) ?? mainSock;
        if (open) await applyGroupState(sock, group, 'open', 'not_announcement', now.stamp);
        if (close) await applyGroupState(sock, group, 'close', 'announcement', now.stamp);
    }
};

export const startGroupScheduler = (getSocket) => {
    if (groupTask) return;

    groupTask = setInterval(async () => {
        try {
            const sock = getSocket?.();
            if (!sock?.user) return;

            await runDueSchedules(sock);
        } catch (err) {
            logger.error(`[GROUP-SCHEDULER] Task error: ${err.message}`);
        }
    }, 60 * 1000);

    logger.info('Group auto open/close scheduler started');
};

export const stopGroupScheduler = () => {
    if (groupTask) {
        clearInterval(groupTask);
        groupTask = null;
    }
};
