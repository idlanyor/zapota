/**
 * IrengCloud static-QRIS billing: the backend asks the bot to notify the owner,
 * the owner replies "ya" to that message, and the bot confirms the payment back
 * to the backend with an HMAC-signed request.
 */
import crypto from 'node:crypto';
import { env } from '../config/env.js';
import { settings } from '../config/settings.js';
import { decodeJid } from '../utils/serialize.js';
import { billingRequestRepo } from '../database/repos/billingRequestRepo.js';
import logger from '../utils/logger.js';

const DEFAULT_CONFIRM_URL = 'https://irengcloud.com/api/zapota/payment/confirm';
const rupiah = (n) => `Rp ${Number(n).toLocaleString('id-ID')}`;
const YES = new Set(['ya', 'y', 'iya', 'yes']);

export const isYes = (text) => YES.has(String(text || '').trim().toLowerCase());

export const formatRequest = ({ reference, externalId, amount, baseAmount, uniqueCode, description, customer, type }) =>
    `*「 MENUNGGU PEMBAYARAN QRIS 」* 💳\n\n` +
    `🔖 *Invoice:* \`${externalId}\`\n` +
    (description ? `📦 *Item:* ${description}${type ? ` (${type})` : ''}\n` : '') +
    (customer ? `👤 *Pelanggan:* ${customer}\n` : '') +
    `💰 *Total transfer:* *${rupiah(amount)}*\n` +
    `   _(tagihan ${rupiah(baseAmount)} + kode unik ${uniqueCode})_\n\n` +
    `Cek mutasi GoPay Merchant. Jika dana *${rupiah(amount)}* sudah masuk, ` +
    `*balas pesan ini dengan "ya"*.\n\n` +
    `_Ref: ${reference}_`;

/** Send (or re-use) the owner message for a payment request. */
export const sendPaymentRequest = async (sock, input) => {
    const ownerJid = decodeJid(settings.ownerNumber);
    if (!ownerJid) throw new Error('OWNER_NUMBER is not configured');

    const existing = await billingRequestRepo.findByReference(input.reference);
    if (existing?.messageId && existing.status !== 'confirmed' && existing.amount === input.amount) {
        return { messageId: existing.messageId, reused: true };
    }

    await billingRequestRepo.upsert(input);
    const sent = await sock.sendMessage(ownerJid, { text: formatRequest(input) });
    const messageId = sent?.key?.id;
    if (!messageId) throw new Error('WhatsApp did not return a message id');

    await billingRequestRepo.update(input.reference, { messageId, chat: ownerJid, status: 'pending', lastError: null });
    return { messageId, reused: false };
};

export const sign = (rawBody, secret) => crypto.createHmac('sha256', secret).update(rawBody).digest('hex');

/** POST the confirmation to the IrengCloud backend. */
export const postConfirmation = async ({ reference, amount, messageId, confirmedBy }) => {
    const secret = env.IRENG_BILLING_SECRET;
    if (!secret) throw new Error('IRENG_BILLING_SECRET is not configured');

    const raw = JSON.stringify({ reference, amount, message_id: messageId, confirmed_by: confirmedBy });
    const res = await fetch(env.IRENG_BILLING_CONFIRM_URL || DEFAULT_CONFIRM_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'X-Signature': sign(raw, secret) },
        body: raw,
        signal: AbortSignal.timeout(30_000),
    });
    let data = {};
    try {
        data = await res.json();
    } catch {
        // non-JSON error page
    }
    return { ok: res.ok && data.ok === true, status: res.status, message: data.message || `HTTP ${res.status}`, data };
};

/**
 * Owner replied to a message. Returns true when the reply belonged to a billing
 * request (handled), false to let the pipeline continue.
 */
export const handleOwnerReply = async (m) => {
    const quotedId = m.quoted?.id;
    if (!quotedId || !isYes(m.body)) return false;

    const request = await billingRequestRepo.findByMessageId(quotedId);
    if (!request) return false;

    if (request.status === 'confirmed') {
        await m.reply(`ℹ️ Invoice \`${request.externalId}\` sudah dikonfirmasi lunas sebelumnya.`);
        return true;
    }
    if (!(await billingRequestRepo.claim(request.reference))) {
        await m.reply(`⏳ Konfirmasi \`${request.externalId}\` sedang diproses.`);
        return true;
    }

    await m.react?.('⏳');
    try {
        const result = await postConfirmation({
            reference: request.reference,
            amount: request.amount,
            messageId: quotedId,
            confirmedBy: m.sender,
        });
        if (!result.ok) throw new Error(result.message);

        await billingRequestRepo.update(request.reference, { status: 'confirmed', confirmedBy: m.sender, lastError: null });
        await m.react?.('✅');
        await m.reply(
            `✅ *PEMBAYARAN DIKONFIRMASI*\n\n` +
                `🔖 Invoice: \`${request.externalId}\`\n` +
                `💰 ${rupiah(request.amount)}\n` +
                `_${result.message}_`
        );
    } catch (err) {
        logger.error(`Billing confirm failed for ${request.reference}: ${err.message}`, 'BILLING');
        await billingRequestRepo.update(request.reference, { status: 'pending', lastError: err.message });
        await m.react?.('❌');
        await m.reply(`❌ Gagal konfirmasi \`${request.externalId}\`: ${err.message}\n\nBalas "ya" lagi untuk mencoba ulang.`);
    }
    return true;
};
