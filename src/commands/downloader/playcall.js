import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { downloadYouTubeAudio, resolveYouTubeVideo } from '../../lib/ytdlp.js';
import { MAX_PLAYCALL_SECONDS } from '../../wa/callPlayback.js';
import logger from '../../utils/logger.js';

const run = promisify(execFile);
const limits = { maxFilesize: '15M', maxDurationSec: MAX_PLAYCALL_SECONDS, timeoutMs: 60_000 };

const loadTestAudio = async () => {
    const { stdout } = await run(
        'ffmpeg',
        [
            '-v',
            'error',
            '-f',
            'lavfi',
            '-i',
            'sine=frequency=440:duration=3',
            '-f',
            'mp3',
            'pipe:1',
        ],
        { encoding: 'buffer', timeout: 10_000 }
    );
    return { buffer: stdout, title: 'Nada tes 3 detik' };
};

export default {
    name: 'playcall',
    description: 'Putar audio di panggilan WhatsApp',
    category: 'Downloader',
    guards: ['owner', 'private'],
    execute: async (sock, m, args, text) => {
        if (!sock.callPlayback) return m.reply('Playback panggilan belum aktif di bot ini.');
        const query = text?.trim();
        if (!query)
            return m.reply('Kirim *.playcall test* atau *.playcall <judul atau link YouTube>*.');

        try {
            const title = await sock.callPlayback.prepare([m.chat, m.chatAlt], async () => {
                if (query.toLowerCase() === 'test') return loadTestAudio();
                const video = await resolveYouTubeVideo(query);
                return downloadYouTubeAudio(video.url, { limits });
            });
            await m.reply(`*${title}* siap. Telepon bot lewat WhatsApp dalam 2 menit.`);
        } catch (error) {
            logger.error(`[playcall] ${error.message}`, 'PLAYCALL');
            await m.reply(`Gagal menyiapkan audio. ${error.message}`);
        }
    },
};
