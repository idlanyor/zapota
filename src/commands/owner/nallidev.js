import http from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { settings } from '../../config/settings.js';
import { isSubBot } from '../../lib/botProfile.js';

const socketPath = '/root/.nalli-dev/wallet.sock';
const base = '/topup-requests';
const stateFile = '/root/.nalli-dev/last.json';
const polls = new Map();
const notifications = new Map();
const terminal = new Set(['approved', 'rejected', 'expired', 'cancelled']);

function request(phone, path, body, key, socket = socketPath) {
    return new Promise((resolve, reject) => {
        const headers = { 'X-WhatsApp-Phone': phone };
        if (key) headers['Idempotency-Key'] = key;
        let payload;
        if (Buffer.isBuffer(body)) {
            const boundary = 'nalli' + createHash('sha256').update(body).digest('hex').slice(0, 24);
            headers['Content-Type'] = 'multipart/form-data; boundary=' + boundary;
            const png = body[0] === 137;
            payload = Buffer.concat([
                Buffer.from(
                    `--${boundary}\r\nContent-Disposition: form-data; name="proof"; filename="test.${png ? 'png' : 'jpg'}"\r\nContent-Type: image/${png ? 'png' : 'jpeg'}\r\n\r\n`
                ),
                body,
                Buffer.from(`\r\n--${boundary}--\r\n`),
            ]);
        } else if (body) {
            headers['Content-Type'] = 'application/json';
            payload = Buffer.from(JSON.stringify(body));
        }
        if (payload) headers['Content-Length'] = payload.length;
        const req = http.request(
            { socketPath: socket, path, method: body ? 'POST' : 'GET', headers, timeout: 12000 },
            (res) => {
                let text = '';
                res.setEncoding('utf8');
                res.on('error', reject);
                res.on('data', (c) => (text += c));
                res.on('end', () => {
                    try {
                        const data = JSON.parse(text);
                        if (res.statusCode === 409 && data.data?.id)
                            return resolve({ ...data.data, conflict: true });
                        if (res.statusCode < 200 || res.statusCode >= 300)
                            return reject(
                                Object.assign(new Error('Request failed'), {
                                    status: res.statusCode,
                                })
                            );
                        resolve(data.data);
                    } catch {
                        reject(new Error('Invalid DEV response'));
                    }
                });
            }
        );
        req.on('timeout', () => req.destroy(new Error('Timeout')));
        req.on('error', reject);
        req.end(payload);
    });
}

function summary(row) {
    const lines = [`[BUYER DEV] #${row.id} · RM ${Number(row.amount).toFixed(2)} · ${row.status}`];
    if (row.wallet_balance != null) lines.push('Saldo demo RM ' + row.wallet_balance);
    if (row.status === 'pending')
        lines.push(
            'SIMULASI. Jangan transfer uang asli.',
            'Batas: ' + row.expires_at,
            'Balas gambar dummy JPG/PNG atau kirim dengan caption .deposit proof ' + row.id,
            'Batal: .deposit cancel ' + row.id
        );
    if (row.status === 'awaiting_review') lines.push('Menunggu verifikasi admin DEV.');
    if (row.status === 'expired' || row.status === 'cancelled')
        lines.push('Jika sudah membayar, hubungi admin. Jangan bayar lagi.');
    if (row.status === 'rejected') lines.push('Alasan: ' + row.note);
    return lines.join('\n');
}

const routeFile = (id) => '/root/.nalli-dev/buyer-' + Number(id) + '.json';
async function destination(id, owner) {
    try {
        const route = JSON.parse(await readFile(routeFile(id), 'utf8'));
        if (route.owner === owner && /^[0-9-]+@g\.us$/.test(route.chat)) return route.chat;
    } catch (e) {
        if (e.code !== 'ENOENT') throw e;
    }
    return owner;
}

function watch(sock, jid, phone, id) {
    if (polls.has(id)) return;
    const until = Date.now() + 1800000;
    let step = 0;
    const schedule = () => {
        const delay = [5000, 10000, 20000, 60000][Math.min(step++, 3)];
        if (Date.now() + delay > until) {
            polls.delete(id);
            return;
        }
        const timer = setTimeout(async () => {
            if (polls.get(id) !== timer) return;
            try {
                const row = await request(phone, base + '/' + id);
                if (polls.get(id) !== timer) return;
                if (terminal.has(row.status)) {
                    polls.delete(id);
                    if (
                        (jid.endsWith('@g.us') ||
                            [settings.ownerNumber, settings.ownerLid].includes(jid)) &&
                        settings.ownerNumber.split('@')[0] === phone
                    )
                        await sock.sendMessage(jid, { text: summary(row) }).catch(() => {});
                    return;
                }
            } catch (e) {
                if (![429, 502, 503, 504].includes(e.status)) {
                    polls.delete(id);
                    return;
                }
            }
            if (polls.get(id) === timer) schedule();
        }, delay);
        timer.unref();
        polls.set(id, timer);
    };
    schedule();
}

export default {
    name: 'deposit',
    aliases: ['nsbind'],
    category: 'Owner',
    guards: ['owner'],
    description: 'NalliShop DEV • owner-only wallet simulation',
    async execute(sock, m, args) {
        const owner = settings.ownerNumber;
        const jid = m.chat;
        if (
            !owner ||
            !/^\d{8,15}@s\.whatsapp\.net$/.test(owner) ||
            isSubBot(sock) ||
            (m.isGroup && !jid?.endsWith('@g.us')) ||
            m.fromMe ||
            m.key?.fromMe ||
            !jid ||
            (!m.isGroup && m.sender !== jid) ||
            !m.sender ||
            ![owner, settings.ownerLid].includes(m.sender) ||
            !m.key?.id ||
            m.msg?.contextInfo?.isForwarded ||
            m.msg?.contextInfo?.forwardingScore
        )
            return;
        const phone = owner.split('@')[0];
        const reply = (text) => m.reply(text);
        const review = (id, action, note) =>
            request(
                phone,
                '/review',
                { id, phone, action, note },
                null,
                '/root/.nalli-dev/review.sock'
            );
        async function card(id) {
            const item = await review(id, 'review');
            if (!item.image)
                return sock.sendMessage(owner, {
                    text: '[ADMIN DEV] #' + id + ' · ' + item.status,
                });
            const caption = [
                '[ADMIN DEV] #' + id + ' · RM ' + Number(item.amount).toFixed(2),
                item.name + ' · ' + phone,
                item.channel,
                'Simulasi saja. Periksa bukti dummy.',
                '.deposit approve ' + id,
                '.deposit reject ' + id + ' ALASAN',
            ].join('\n');
            await sock.sendMessage(owner, { image: Buffer.from(item.image, 'base64'), caption });
            if (sock.sendInteractiveButtons)
                await sock
                    .sendInteractiveButtons(owner, {
                        title: 'ADMIN DEV',
                        text: 'Verifikasi deposit #' + id,
                        footer: 'Simulasi',
                        interactiveButtons: [
                            ['Setujui', 'approve'],
                            ['Tolak', 'reject'],
                        ].map(([label, action]) => ({
                            name: 'quick_reply',
                            buttonParamsJson: JSON.stringify({
                                display_text: label,
                                id: '.deposit ' + action + ' ' + id,
                            }),
                        })),
                    })
                    .catch(() => {});
        }
        try {
            if (m.command === 'nsbind') {
                if (args.length) return reply('DEV: .nsbind tanpa kode. Jangan kirim kredensial.');
                await request(phone, '/bind', {});
                await request(phone, '/payment-info');
                return reply(
                    '[NalliShop DEV] Gold demo terhubung. Coba .deposit 20.10 — tanpa transfer asli.'
                );
            }
            const [op, id] = args;
            if (['review', 'approve', 'reject'].includes(op)) {
                if (m.isGroup) return reply('[ADMIN DEV] Gunakan chat pribadi untuk verifikasi.');
                if (!/^[1-9][0-9]{0,14}$/.test(id) || (op !== 'reject' && args.length !== 2))
                    return reply('[ADMIN DEV] .deposit review ID');
                if (op === 'review') return await card(id);
                const note = args.slice(2).join(' ').trim();
                if (op === 'reject' && (!note || note.length > 500))
                    return reply(
                        '[ADMIN DEV] Alasan wajib (1–500 karakter). Ketik .deposit reject ' +
                            id +
                            ' ALASAN'
                    );
                clearTimeout(polls.get(Number(id)));
                polls.delete(Number(id));
                const result = await review(id, op, note);
                await reply('[ADMIN DEV] #' + id + ' · ' + result.status);
                const buyer = await destination(id, owner);
                const updated = await request(phone, base + '/' + id);
                return sock.sendMessage(buyer, { text: summary(updated) });
            }
            let row;
            if (args.length === 1 && /^\d{1,10}(\.\d{1,2})?$/.test(op)) {
                const info = await request(phone, '/payment-info');
                if (!info.accounts?.length) return reply('Rekening simulasi belum tersedia.');
                const key = createHash('sha256')
                    .update(phone + ':' + m.key.id)
                    .digest('hex');
                row = await request(
                    phone,
                    base,
                    {
                        user_id: info.user_id,
                        amount: op,
                        source: 'bot',
                        payment_channel: 'bank_transfer',
                    },
                    key
                );
                await writeFile(stateFile, JSON.stringify({ id: row.id }), { mode: 0o600 });
            } else if (op === 'status' && args.length <= 2) {
                const last =
                    id ??
                    (await readFile(stateFile, 'utf8')
                        .then((t) => JSON.parse(t).id)
                        .catch(() => null));
                if (!/^[1-9]\d*$/.test(last)) return reply('Gunakan .deposit status ID');
                row = await request(phone, base + '/' + last);
            } else if (
                args.length === 2 &&
                /^[1-9]\d*$/.test(id) &&
                ['cancel', 'proof'].includes(op)
            ) {
                if (op === 'cancel') row = await request(phone, base + '/' + id + '/cancel', {});
                else {
                    const image = m.mtype === 'imageMessage' ? m : m.quoted;
                    const media = image?.msg ?? image;
                    const allowed = [owner, settings.ownerLid].filter(Boolean);
                    if (
                        image?.mtype !== 'imageMessage' ||
                        typeof image.download !== 'function' ||
                        (image !== m &&
                            ((m.isGroup ? image.chat !== jid : !allowed.includes(image.chat)) ||
                                !allowed.includes(image.sender) ||
                                image.fromMe)) ||
                        image.isViewOnce ||
                        media?.viewOnce ||
                        media?.contextInfo?.isForwarded ||
                        media?.contextInfo?.forwardingScore ||
                        (media?.mimetype && !/^image\/(jpeg|png)$/i.test(media.mimetype)) ||
                        Number(media?.fileLength) > 5242880
                    )
                        return reply(
                            'Balas gambar dummy JPG/PNG milik sendiri (maks. 5 MB) atau kirim gambar dengan caption .deposit proof ' +
                                id
                        );
                    let bytes;
                    try {
                        bytes = await image.download();
                    } catch {
                        return reply(
                            'Gambar tidak dapat diunduh. Kirim ulang sebagai gambar dengan caption .deposit proof ' +
                                id
                        );
                    }
                    if (!bytes?.length || bytes.length > 5242880)
                        return reply('File tidak valid atau terlalu besar.');
                    row = await request(phone, base + '/' + id + '/proof', Buffer.from(bytes));
                }
            } else
                return reply(
                    'NalliShop DEV (tanpa pembayaran nyata)\n.nsbind\n.deposit 20.10\n.deposit proof ID (balas gambar dummy atau gunakan caption)\n.deposit status [ID]\n.deposit cancel ID'
                );
            if (!row.conflict && m.isGroup && ['pending', 'awaiting_review'].includes(row.status)) {
                await writeFile(routeFile(row.id), JSON.stringify({ owner, chat: jid }), {
                    mode: 0o600,
                });
                clearTimeout(polls.get(row.id));
                polls.delete(row.id);
            }
            if (row.status === 'awaiting_review')
                watch(sock, await destination(row.id, owner), phone, row.id);
            if (row.status === 'awaiting_review') {
                const key = String(row.id);
                if (!notifications.has(key)) {
                    const sending = card(key)
                        .then(() => {
                            setTimeout(() => notifications.delete(key), 60000).unref();
                        })
                        .catch(() => {
                            notifications.delete(key);
                            throw new Error('Review notification failed');
                        });
                    notifications.set(key, sending);
                }
                try {
                    await notifications.get(key);
                } catch {
                    return reply(
                        summary(row) +
                            '\nGagal mengirim bukti ke admin. Coba .deposit status ' +
                            key
                    );
                }
                return reply(summary(row) + '\nBukti dikirim ke chat pribadi admin DEV.');
            }
            return reply(summary(row));
        } catch (e) {
            return reply(
                {
                    403: 'DEV: gunakan .nsbind terlebih dahulu.',
                    404: 'Deposit tidak ditemukan.',
                    422: 'Periksa nominal minimum RM 1 atau gambar JPG/PNG maksimal 5 MB.',
                    429: 'Tunggu satu menit sebelum mencoba lagi.',
                }[e.status] ?? 'DEV tidak tersedia. Cek .deposit status sebelum mencoba lagi.'
            );
        } finally {
            if (m.isGroup && sock.sendPresenceUpdate)
                sock.sendPresenceUpdate('paused', jid).catch(() => {});
        }
    },
};
