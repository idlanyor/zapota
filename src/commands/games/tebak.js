import fs from 'node:fs';
import { sessionManager } from '../../utils/session.js';

const dir = new URL('../../assets/games/', import.meta.url);
const load = (f) => JSON.parse(fs.readFileSync(new URL(f, dir), 'utf8'));
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]/g, '');

// name → dataset + how to turn an entry into { soal, jawaban }
const GAMES = [
    ['tebakkata', 'tebakkata.json', 'Tebak Kata', ['tkata']],
    ['tebaktebakan', 'tebaktebakan.json', 'Tebak-tebakan', ['tebakan']],
    ['tekateki', 'tekateki.json', 'Teka-teki', ['tekis']],
    ['asahotak', 'asahotak.json', 'Asah Otak', []],
    ['siapakahaku', 'siapakahaku.json', 'Siapakah Aku', ['siapaaku']],
    ['susunkata', 'susunkata.json', 'Susun Kata', [], (e) => `${e.soal}\n_Tipe: ${e.tipe}_`],
    ['lengkapikalimat', 'lengkapikalimat.json', 'Lengkapi Kalimat', ['lengkapi']],
    ['caklontong', 'caklontong.json', 'Cak Lontong', [], null, (e) => e.desc],
    ['tebakbendera', 'tebakbendera.json', 'Tebak Bendera', ['bendera'], (e) => `Bendera apakah ini?\n\n${e.bendera}`, null, 'nama'],
];

export default GAMES.map(([name, file, title, aliases, fmt, extra, key = 'jawaban']) => {
    const data = load(file);
    return {
        name,
        aliases,
        description: `Game ${title}`,
        category: 'Games',
        execute: async (sock, m) => {
            if (sessionManager.get(m.chat)) {
                return m.reply('Selesaikan game yang sedang berlangsung dulu (ketik .nyerah untuk menyerah).');
            }
            const e = data[Math.floor(Math.random() * data.length)];
            sessionManager.create(m.chat, {
                commandName: name,
                jawaban: String(e[key]).trim(),
                extra: extra?.(e) || '',
            });
            await m.reply(
                `*${title.toUpperCase()}*\n\n${fmt ? fmt(e) : e.soal}\n\n_Ketik jawabanmu langsung. .clue untuk petunjuk, .nyerah untuk menyerah (2 menit)._`
            );
        },
        handleSession: async (sock, m, session) => {
            if (!m.body || norm(m.body) !== norm(session.data.jawaban)) return;
            if (!sessionManager.delete(m.chat)) return; // sudah dijawab orang lain
            const { jawaban, extra } = session.data;
            await m.reply(
                `🎉 *BENAR!* @${m.sender.split('@')[0]}\nJawaban: *${jawaban}*${extra ? `\n_${extra}_` : ''}`,
                { mentions: [m.sender] }
            );
        },
    };
});
