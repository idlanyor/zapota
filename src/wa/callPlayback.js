import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import logger from '../utils/logger.js';
import { jidNormalizedUser } from './helpers.js';

const WAIT_MS = 2 * 60_000;
export const MAX_PLAYCALL_SECONDS = 6 * 60;

const callerJid = (value) =>
    /^\d+$/.test(value) ? `${value}@s.whatsapp.net` : jidNormalizedUser(value);

export const createCallPlayback = (zapo) => {
    const { voip } = zapo;
    let pending;
    let active;

    const clearPending = () => {
        clearTimeout(pending?.timer);
        pending = undefined;
    };

    const clearActive = (session) => {
        if (!session || active !== session) return;
        clearTimeout(session.timer);
        active = undefined;
    };

    const report = (error) => logger.error(`[playcall] ${error.message}`, 'PLAYCALL');

    const end = async (session) => {
        if (active !== session || session.ending) return;
        session.ending = true;
        try {
            if (session.isGroupCall) await voip.leaveCall(session.callId);
            else await voip.endCall(session.callId);
        } catch (error) {
            report(error);
        } finally {
            clearActive(session);
        }
    };

    const onIncoming = async (call) => {
        const { callId, peerJid, callerPn, canAccept, isGroupCall, groupJid, mediaType } = call;
        if (active || !pending?.audio || !canAccept || mediaType !== 'audio') return;
        if (pending.groupJid) {
            if (!isGroupCall || groupJid !== pending.groupJid) return;
        } else if (
            isGroupCall ||
            ![peerJid, callerPn].some((jid) => pending.callers.has(callerJid(jid)))
        ) {
            return;
        }

        const { audio } = pending;
        clearPending();
        const session = { callId, isGroupCall };
        active = session;
        session.timer = setTimeout(
            () => void end(session),
            (MAX_PLAYCALL_SECONDS + 45) * 1000
        ).unref();

        let directory;
        try {
            await voip.acceptCall(callId);
            if (active !== session || session.ending) return;
            directory = await mkdtemp(path.join(tmpdir(), 'kanata-playcall-'));
            const file = path.join(directory, 'audio.mp3');
            await writeFile(file, audio);
            if (active === session && !session.ending) await voip.loadAudio(callId, file);
        } catch (error) {
            report(error);
            await end(session);
        } finally {
            if (directory) await rm(directory, { recursive: true, force: true }).catch(report);
        }
    };

    zapo.on('voip_call_incoming', (call) => void onIncoming(call));
    zapo.on('voip_call_outbound_audio_finished', ({ callId }) => {
        if (active?.callId === callId) void end(active);
    });
    zapo.on('voip_call_ended', ({ callId }) => {
        if (active?.callId === callId) clearActive(active);
    });
    zapo.on('voip_call_error', report);
    zapo.on('connection', ({ status }) => {
        if (status !== 'close') return;
        clearPending();
        if (active) void end(active);
    });

    return {
        async prepare(jids, loadAudio, { groupJid } = {}) {
            const callers = new Set(jids.map(callerJid).filter(Boolean));
            if (!groupJid && !callers.size)
                throw new Error('Nomor WhatsApp untuk panggilan tidak ditemukan.');
            if (active || (pending && !pending.audio)) {
                throw new Error('Ada audio yang sedang disiapkan atau diputar. Coba lagi nanti.');
            }

            clearPending();
            const request = { callers, groupJid };
            pending = request;
            try {
                const { buffer, title } = await loadAudio();
                if (pending !== request) throw new Error('Bot terputus. Kirim ulang perintah.');
                request.audio = buffer;
                request.timer = setTimeout(clearPending, WAIT_MS).unref();
                return title;
            } catch (error) {
                if (pending === request) clearPending();
                throw error;
            }
        },
    };
};
