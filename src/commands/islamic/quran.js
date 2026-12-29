import axios from 'axios';

const api = axios.create({ baseURL: 'https://equran.id/api/v2', timeout: 30_000 });
const clean = (s) => String(s || '').replace(/<\/?[^>]+>/g, '');

const fetchSurah = async (m, path, n) => {
    const num = Number.parseInt(n, 10);
    if (!(num >= 1 && num <= 114)) {
        await m.reply('Berikan nomor surah 1-114.\nContoh: .surah 2');
        return null;
    }
    try {
        return (await api.get(`/${path}/${num}`)).data.data;
    } catch {
        await m.reply('Gagal mengambil data dari equran.id, coba lagi nanti.');
        return null;
    }
};

const header = (d) =>
    `*${d.namaLatin}* (${d.nama})\nArti: ${d.arti}\nTurun di: ${d.tempatTurun}\nJumlah ayat: ${d.jumlahAyat}`;

export default [
    {
        name: 'surah',
        description: 'Info surah Al-Quran',
        category: 'Islamic',
        execute: async (sock, m, args) => {
            const d = await fetchSurah(m, 'surat', args[0]);
            if (d) await m.reply(`${header(d)}\n\n${clean(d.deskripsi)}`);
        },
    },
    {
        name: 'tafsir',
        description: 'Tafsir surah per ayat (.tafsir <surah> [ayat])',
        category: 'Islamic',
        execute: async (sock, m, args) => {
            const d = await fetchSurah(m, 'tafsir', args[0]);
            if (!d) return;
            const ayat = Number.parseInt(args[1], 10) || 1;
            const t = d.tafsir.find((x) => x.ayat === ayat);
            if (!t) return m.reply(`Ayat tidak ada. ${d.namaLatin} punya ${d.jumlahAyat} ayat.`);
            // WhatsApp text limit; longer tafsir is cut instead of split.
            const body = t.teks.length > 3500 ? `${t.teks.slice(0, 3500)}…` : t.teks;
            await m.reply(`*Tafsir ${d.namaLatin} ayat ${ayat}*\n\n${body}\n\n_.tafsir ${d.nomor} <ayat> untuk ayat lain_`);
        },
    },
    {
        name: 'murottal',
        description: 'Murottal surah (Misyari Rasyid)',
        category: 'Islamic',
        execute: async (sock, m, args) => {
            const d = await fetchSurah(m, 'surat', args[0]);
            if (!d) return;
            await m.reply(`${header(d)}\n\n_Audio sedang dikirim…_`);
            await sock.sendMessage(
                m.chat,
                { audio: { url: d.audioFull['05'] }, mimetype: 'audio/mpeg', fileName: `${d.namaLatin}.mp3` },
                { quoted: m }
            );
        },
    },
];
