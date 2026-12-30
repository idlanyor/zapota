import { jadibotService, JADIBOT } from '../../services/jadibotService.js';
import { getQrBuffer } from '../../services/qrisService.js';
import { getBalance } from '../../services/walletService.js';
import { resolveSenderInfo } from '../../utils/phoneLookup.js';
import { mainSocket } from '../../lib/botProfile.js';
import { settings } from '../../config/settings.js';

const rupiah = (n) => `Rp${Number(n).toLocaleString('id-ID')}`;
const tanggal = (d) =>
    d
        ? new Date(d).toLocaleDateString('id-ID', {
              day: 'numeric',
              month: 'long',
              year: 'numeric',
          })
        : '-';

const button = (display_text, id) => ({
    name: 'quick_reply',
    buttonParamsJson: JSON.stringify({ display_text, id }),
});

const list = (title, sections) => ({
    name: 'single_select',
    buttonParamsJson: JSON.stringify({ title, sections }),
});

/** Text with buttons; plain text when WhatsApp refuses them, so the commands in it stay usable. */
const send = async (sock, m, text, interactiveButtons, footer = 'Kanata Bot') => {
    try {
        return await sock.sendMessage(
            m.chat,
            { title: 'JADIBOT', text, footer, interactiveButtons },
            { quoted: m }
        );
    } catch {
        return m.reply(text);
    }
};

/** Format a pairing code as WhatsApp shows it: XXXX-XXXX. */
const formatCode = (code) =>
    /^[A-Z0-9]{8}$/i.test(code) ? `${code.slice(0, 4)}-${code.slice(4)}` : code;

const PLAN_LINES = Object.entries(JADIBOT.PLANS)
    .map(([days, price]) => `• ${days} hari: *${rupiah(price)}*`)
    .join('\n');

const RISK =
    '⚠️ Bot di nomor WhatsApp berisiko dibatasi atau diblokir WhatsApp, dan risikonya kamu tanggung sendiri. ' +
    'Jangan pakai nomor utama.';

const help = (p) =>
    '🤖 *JADIBOT*\n\n' +
    'Jadikan nomor WhatsApp kamu sebagai bot.\n\n' +
    '*Free*: bot hanya merespon kamu sendiri, di chat pribadi. Mati otomatis kalau 7 hari tidak dipakai.\n\n' +
    '*Premium*: dipakai semua orang, di chat pribadi dan grup, manajemen grup, ' +
    `nama dan banner sendiri, ${JADIBOT.MAX_REPLIES} auto-reply.\n${PLAN_LINES}\n\n` +
    `• *${p}jadibot* — menu\n` +
    `• *${p}jadibot pair* — minta kode pairing\n` +
    `• *${p}jadibot status* — cek jadibot kamu\n` +
    `• *${p}jadibot premium* — beli/perpanjang Premium\n` +
    `• *${p}jadibot nama <nama>* — ganti nama bot\n` +
    `• *${p}jadibot prefix !* — ganti prefix bot (awalnya ${p})\n` +
    `• *${p}jadibot banner* — ganti banner menu (kirim/balas gambar)\n` +
    `• *${p}jadibot reply* — atur auto-reply\n` +
    `• *${p}stopjadibot* — hentikan jadibot\n\n` +
    RISK;

const planRows = (p, method = 'qris', title = 'QRIS') =>
    Object.entries(JADIBOT.PLANS).map(([days, price]) => ({
        title: `Premium ${days} hari`,
        description: `${rupiah(price)} lewat ${title}`,
        id: `${p}jadibot premium ${method} ${days}`,
    }));

/** Bare `.jadibot`: everything this user can do now, as one list. */
const menu = async (sock, m, number, p) => {
    const bot = await jadibotService.describe(number);
    const isPremium = bot?.tier === 'premium';
    const running = bot?.live === 'open';
    const row = (title, description, id) => ({ title, description, id: `${p}${id}` });
    const sections = [
        {
            title: 'Bot kamu',
            rows: [
                ...(running
                    ? []
                    : [row('🔗 Sambungkan bot', 'Minta kode pairing', 'jadibot pair')]),
                row('📊 Status', 'Cek paket dan koneksi', 'jadibot status'),
                ...(running
                    ? [row('🛑 Hentikan bot', 'Bot langsung mati dan dilepas', 'stopjadibot')]
                    : []),
            ],
        },
        ...(isPremium
            ? [
                  {
                      title: 'Atur bot',
                      rows: [
                          row('✏️ Nama bot', bot.botName || 'Masih bawaan', 'jadibot nama'),
                          row('⌨️ Prefix', bot.prefix || 'Masih bawaan', 'jadibot prefix'),
                          row('🖼️ Banner menu', 'Ganti gambar menu', 'jadibot banner'),
                          row('💬 Auto-reply', 'Jawab otomatis per kata kunci', 'jadibot reply'),
                      ],
                  },
              ]
            : []),
        { title: isPremium ? 'Perpanjang Premium' : 'Beli Premium', rows: planRows(p) },
        { title: 'Lainnya', rows: [row('ℹ️ Panduan', 'Semua perintah jadibot', 'jadibot help')] },
    ];
    return send(
        sock,
        m,
        '🤖 *JADIBOT*\n\nJadikan nomor WhatsApp kamu sebagai bot.\n\n' +
            (isPremium
                ? `Paket: *Premium* sampai ${tanggal(bot.premiumUntil)}\n`
                : '*Free*: hanya merespon kamu, di chat pribadi.\n' +
                  `*Premium*: untuk semua orang dan grup.\n${PLAN_LINES}\n`) +
            `Koneksi: ${running ? '🟢 Tersambung' : '⚫ Belum tersambung'}\n\n${RISK}`,
        [list('Pilih menu', sections)],
        `Tombol tidak muncul? Ketik ${p}jadibot help`
    );
};

/**
 * The sender's real phone number. A pairing code works only on the phone of
 * the number it was issued for, so users can only link their own number.
 */
const senderNumber = async (m) => {
    const { canonicalJid, phoneNumber } = await resolveSenderInfo(m);
    return canonicalJid?.endsWith('@s.whatsapp.net') ? phoneNumber : null;
};

const pair = async (sock, m, number, p) => {
    const mainNumber = mainSocket()?.user?.id?.split('@')[0].split(':')[0];
    if (number === mainNumber) return m.reply('❌ Nomor bot utama tidak bisa dijadikan jadibot.');

    await m.react('⏳');
    const result = await jadibotService.requestPairing({ number, ownerJid: m.sender });

    if (!result.ok) {
        await m.react('❌');
        const reasons = {
            running: `✅ Jadibot kamu sudah aktif. Cek dengan *${p}jadibot status*.`,
            busy: '⏳ Kode pairing kamu sedang dibuat, tunggu sebentar.',
            full:
                `😔 Slot Jadibot Free sedang penuh (${result.max} sesi). Coba lagi nanti, ` +
                `atau ambil Premium (*${p}jadibot premium*) yang tidak dibatasi slot.`,
            no_code:
                '❌ Gagal mendapatkan kode pairing dari WhatsApp. Coba lagi beberapa saat lagi.',
        };
        return m.reply(reasons[result.reason] || '❌ Gagal memulai jadibot.');
    }

    await m.react('✅');
    // Plain text on purpose: phones can drop button messages without any error.
    await m.reply(
        '🔗 *KODE PAIRING JADIBOT*\n\n' +
            `*${formatCode(result.code)}*\n\n` +
            '*Cara memakai:*\n' +
            '1. Buka WhatsApp di HP nomor ini\n' +
            '2. Ketuk ⋮ / Setelan → *Perangkat tertaut*\n' +
            '3. *Tautkan perangkat* → *Tautkan dengan nomor telepon saja*\n' +
            '4. Masukkan kode di atas\n\n' +
            `⏱️ Kode berlaku ${JADIBOT.PAIRING_TIMEOUT_MS / 60_000} menit. ` +
            'Jangan berikan kode ini ke orang lain.\n\n' +
            RISK
    );
    await sock.sendMessage(m.chat, { text: result.code });
};

const showStatus = async (sock, m, number, p) => {
    const bot = await jadibotService.describe(number);
    if (!bot || (bot.status === 'stopped' && bot.tier !== 'premium')) {
        return send(
            sock,
            m,
            `Kamu belum punya jadibot aktif. Ketik *${p}jadibot pair* untuk mulai.`,
            [button('🔗 Sambungkan bot', `${p}jadibot pair`)]
        );
    }
    const live = { open: '🟢 Tersambung', connecting: '🟡 Menyambung', close: '🟠 Terputus' };
    return send(
        sock,
        m,
        '🤖 *STATUS JADIBOT*\n\n' +
            `Nomor: ${bot.number}\n` +
            (bot.botName ? `Nama: ${bot.botName}\n` : '') +
            `Paket: *${bot.tier === 'premium' ? 'Premium' : 'Free'}*\n` +
            (bot.tier === 'premium' ? `Premium sampai: ${tanggal(bot.premiumUntil)}\n` : '') +
            `Koneksi: ${bot.status === 'stopped' ? '⚫ Dihentikan' : live[bot.live] || '⚫ Offline'}` +
            (bot.status === 'stopped'
                ? `\n\nKetik *${p}jadibot pair* untuk menyambungkan lagi.`
                : ''),
        [
            ...(bot.status === 'stopped' ? [button('🔗 Sambungkan lagi', `${p}jadibot pair`)] : []),
            button(
                bot.tier === 'premium' ? '💎 Perpanjang Premium' : '💎 Beli Premium',
                `${p}jadibot premium`
            ),
        ]
    );
};

const premium = async (sock, m, number, args, p) => {
    const method = (args[1] || '').toLowerCase();
    const days = Number(args[2] || JADIBOT.PREMIUM_DAYS);
    const bot = await jadibotService.describe(number);

    if (!['qris', 'bayar'].includes(method) || !JADIBOT.PLANS[days]) {
        const balance = await getBalance(m.sender);
        return send(
            sock,
            m,
            `💎 *JADIBOT PREMIUM*\n\n${PLAN_LINES}\n` +
                `Saldo kamu: ${rupiah(balance)}\n` +
                (bot?.tier === 'premium'
                    ? `Premium aktif sampai: ${tanggal(bot.premiumUntil)} (akan diperpanjang)\n`
                    : '') +
                '\n✨ Bot bisa dipakai semua orang, juga di grup\n✨ Fitur manajemen grup\n' +
                `✨ Nama dan banner sendiri\n✨ ${JADIBOT.MAX_REPLIES} auto-reply\n\n` +
                `Bayar QRIS: *${p}jadibot premium qris 30* (atau 7)\n` +
                `Bayar saldo: *${p}jadibot premium bayar 30* (atau 7)`,
            [
                list('Pilih paket', [
                    { title: 'Bayar QRIS', rows: planRows(p) },
                    ...(balance >= Math.min(...Object.values(JADIBOT.PLANS))
                        ? [{ title: 'Bayar saldo', rows: planRows(p, 'bayar', 'saldo') }]
                        : []),
                ]),
            ]
        );
    }

    if (method === 'qris') {
        const order = await jadibotService.createOrder({ number, ownerJid: m.sender, days });
        return sock.sendMessage(
            m.chat,
            {
                image: await getQrBuffer(order.qris),
                mimetype: 'image/png',
                caption:
                    `💳 *JADIBOT PREMIUM ${days} HARI*\n\n` +
                    `Total: *${rupiah(order.amount)}*\n` +
                    'Bayar *persis* nominal itu, angka uniknya dipakai untuk mengenali pembayaranmu.\n\n' +
                    `Kode: ${order.reference}\nBerlaku ${JADIBOT.ORDER_TTL_MS / 60_000} menit. ` +
                    'Premium aktif setelah pembayaran terkonfirmasi, dan kamu akan dikabari di sini.',
            },
            { quoted: m }
        );
    }

    await jadibotService.ensureRecord(number, m.sender);
    const result = await jadibotService.upgradePremium({ number, payerJid: m.sender, days });
    if (!result.ok) {
        return send(
            sock,
            m,
            `❌ Saldo tidak cukup. Saldo kamu ${rupiah(result.balance)}, butuh ${rupiah(JADIBOT.PLANS[days])}.\n` +
                `Bayar langsung: *${p}jadibot premium qris ${days}*`,
            [button('💳 Bayar QRIS', `${p}jadibot premium qris ${days}`)]
        );
    }
    return m.reply(
        '✅ *Jadibot Premium aktif!*\n\n' +
            `Berlaku sampai: *${tanggal(result.premiumUntil)}*\n` +
            `Sisa saldo: ${rupiah(result.balance)}\n\n` +
            (jadibotService.isRunning(number)
                ? 'Jadibot kamu sekarang bisa dipakai semua orang dan di grup.'
                : `Sambungkan jadibot kamu dengan *${p}jadibot pair*.`)
    );
};

const banner = async (sock, m, number, args, p) => {
    if (args[1]?.toLowerCase() === 'reset') {
        await jadibotService.setBanner(number, null);
        return m.reply('✅ Banner kembali ke bawaan.');
    }
    const source = [m, m.quoted].find((x) => x?.mtype === 'imageMessage');
    if (!source) {
        return send(
            sock,
            m,
            `Kirim atau balas gambar dengan *${p}jadibot banner*.\nKembali ke bawaan: *${p}jadibot banner reset*`,
            [button('Pakai banner bawaan', `${p}jadibot banner reset`)]
        );
    }
    await jadibotService.setBanner(number, await source.download());
    return m.reply('✅ Banner menu bot kamu sudah diganti.');
};

const autoReply = async (sock, m, number, text, p) => {
    const [, action = '', rest = ''] = text.match(/^\S+\s*(\S*)\s*([\s\S]*)$/) || [];
    const cut = rest.indexOf('|');
    if (action.toLowerCase() === 'add' && cut > 0 && rest.slice(cut + 1).trim()) {
        const key = await jadibotService.setReply(number, rest.slice(0, cut), rest.slice(cut + 1));
        return m.reply(`✅ Auto-reply *${key}* disimpan.`);
    }
    if (action.toLowerCase() === 'del' && rest.trim()) {
        const key = await jadibotService.setReply(number, rest, '');
        return m.reply(`✅ Auto-reply *${key}* dihapus.`);
    }
    const saved = await jadibotService.listReplies(number);
    return send(
        sock,
        m,
        `💬 *AUTO-REPLY* (${saved.length}/${JADIBOT.MAX_REPLIES})\n\n` +
            (saved.map((r) => `• *${r.keyword}*: ${r.reply}`).join('\n') || 'Belum ada.') +
            `\n\nTambah: *${p}jadibot reply add harga | Mulai Rp10.000*\n` +
            `Hapus: *${p}jadibot reply del harga*\n\n` +
            'Di chat pribadi cukup mengandung kata kuncinya. Di grup, pesannya harus persis sama.',
        saved.length
            ? [
                  list('Hapus auto-reply', [
                      {
                          title: 'Ketuk untuk menghapus',
                          rows: saved.map((r) => ({
                              title: r.keyword,
                              description: r.reply.slice(0, 60),
                              id: `${p}jadibot reply del ${r.keyword}`,
                          })),
                      },
                  ]),
              ]
            : [button('Kembali ke menu', `${p}jadibot`)]
    );
};

const name = async (sock, m, number, args, p) => {
    const value = args.slice(1).join(' ');
    if (!value) {
        return send(
            sock,
            m,
            `Ketik *${p}jadibot nama Toko Budi* (maksimal ${JADIBOT.MAX_NAME_LENGTH} huruf).\n` +
                `Kembali ke bawaan: *${p}jadibot nama reset*`,
            [button('Pakai nama bawaan', `${p}jadibot nama reset`)]
        );
    }
    const saved = await jadibotService.setName(
        number,
        value.toLowerCase() === 'reset' ? '' : value
    );
    return m.reply(
        saved ? `✅ Nama bot kamu sekarang *${saved}*.` : '✅ Nama bot kembali ke bawaan.'
    );
};

const prefix = async (sock, m, number, args, p) => {
    const value = args[1];
    if (!value) {
        return send(
            sock,
            m,
            `Ketik *${p}jadibot prefix !* supaya bot kamu dipanggil dengan *!menu*.\n` +
                'Prefix yang berbeda juga membuat dua jadibot dalam satu grup tidak saling mendahului.\n' +
                `Kembali ke bawaan: *${p}jadibot prefix reset*`,
            [button('Pakai prefix bawaan', `${p}jadibot prefix reset`)]
        );
    }
    const saved = await jadibotService.setPrefix(
        number,
        value.toLowerCase() === 'reset' ? '' : value
    );
    return m.reply(
        saved
            ? `✅ Bot kamu sekarang dipanggil dengan *${saved}menu*.`
            : '✅ Prefix kembali ke bawaan.'
    );
};

/** Owner: sales this month, open orders and how full the server is. */
const report = async (m, p) => {
    const r = await jadibotService.report();
    const lines = (items, text) => items.map((x) => `• ${text(x)}`).join('\n') || '-';
    return m.reply(
        '📈 *LAPORAN JADIBOT*\n\n' +
            `Bulan ini: *${rupiah(r.income)}* dari ${r.paid} pesanan QRIS\n` +
            `Premium: ${r.premium}/${r.maxPremium}\n` +
            `Tersambung: ${r.running} jadibot, RAM bot ${r.memoryMb} MB\n\n` +
            `*Menunggu dibayar*\n${lines(r.open, (o) => `${o.reference} ${o.number} ${rupiah(o.amount)}`)}\n\n` +
            `*Habis dalam 7 hari*\n${lines(r.expiring, (b) => `${b.number}, ${tanggal(b.premiumUntil)}`)}\n\n` +
            `Tandai lunas: *${p}jadibot lunas <kode>*\nPembelian pakai saldo tidak dihitung.`
    );
};

export default {
    name: 'jadibot',
    aliases: ['subbot'],
    description: 'Jadikan nomor WhatsApp kamu sebagai bot (Free / Premium)',
    category: 'Jadibot',
    guards: ['private'],
    execute: async (sock, m, args, text = '') => {
        const p = settings.prefix;
        const sub = (args[0] || '').toLowerCase();
        if (sub === 'lunas' && m.isOwner) {
            return m.reply(await jadibotService.confirmOrder((args[1] || '').toUpperCase()));
        }
        if (sub === 'laporan' && m.isOwner) return report(m, p);
        const number = await senderNumber(m);
        if (!number) {
            return m.reply(
                '❌ Nomor WhatsApp kamu tidak terbaca. Coba lagi nanti atau hubungi admin.'
            );
        }

        if (!sub) return menu(sock, m, number, p);
        if (sub === 'pair') return pair(sock, m, number, p);
        if (sub === 'help' || sub === 'bantuan') return m.reply(help(p));
        if (sub === 'status') return showStatus(sock, m, number, p);
        if (sub === 'premium') {
            try {
                return await premium(sock, m, number, args, p);
            } catch (err) {
                return m.reply(`❌ ${err.message}`);
            }
        }
        if (['nama', 'prefix', 'banner', 'reply'].includes(sub)) {
            if ((await jadibotService.describe(number))?.tier !== 'premium') {
                return send(sock, m, `🔒 Khusus Jadibot Premium. Lihat *${p}jadibot premium*.`, [
                    button('💎 Lihat Premium', `${p}jadibot premium`),
                ]);
            }
            try {
                if (sub === 'prefix') return await prefix(sock, m, number, args, p);
                if (sub === 'banner') return await banner(sock, m, number, args, p);
                if (sub === 'reply') return await autoReply(sock, m, number, text, p);
                return await name(sock, m, number, args, p);
            } catch (err) {
                return m.reply(`❌ ${err.message}`);
            }
        }
        return m.reply(help(p));
    },
};
