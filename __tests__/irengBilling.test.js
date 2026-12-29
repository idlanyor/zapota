/**
 * IrengCloud static-QRIS billing: owner message + "ya" reply → signed backend confirmation.
 * Repo, settings and fetch are mocked; no WhatsApp or HTTP traffic.
 */
import { jest } from '@jest/globals';
import crypto from 'node:crypto';

process.env.IRENG_BILLING_SECRET = 'billing-secret';
process.env.IRENG_BILLING_CONFIRM_URL = 'https://backend.test/api/zapota/payment/confirm';

const noop = () => {};
const logger = new Proxy({}, { get: () => noop });
const OWNER = '628111000111@s.whatsapp.net';

const rows = new Map();
const billingRequestRepo = {
    findByReference: jest.fn(async (ref) => rows.get(ref) || null),
    findByMessageId: jest.fn(async (id) => [...rows.values()].find((r) => r.messageId === id) || null),
    upsert: jest.fn(async (input) => {
        const row = { status: 'pending', ...rows.get(input.reference), ...input };
        rows.set(input.reference, row);
        return row;
    }),
    update: jest.fn(async (ref, fields) => {
        rows.set(ref, { ...rows.get(ref), ...fields });
        return rows.get(ref);
    }),
    claim: jest.fn(async (ref) => {
        const row = rows.get(ref);
        if (row?.status !== 'pending') return false;
        row.status = 'confirming';
        return true;
    }),
};

jest.unstable_mockModule('../src/utils/logger.js', () => ({ default: logger }));
jest.unstable_mockModule('../src/database/repos/billingRequestRepo.js', () => ({ billingRequestRepo }));
jest.unstable_mockModule('../src/config/settings.js', () => ({ settings: { ownerNumber: OWNER } }));

const billing = await import('../src/services/irengBilling.js');

const request = {
    reference: 'ZQ-INV-1',
    externalId: 'INV-1',
    amount: 50137,
    baseAmount: 50000,
    uniqueCode: 137,
    description: 'Top-up saldo',
};

const replyMessage = (body, quotedId = 'MSG1') => ({
    body,
    sender: OWNER,
    quoted: quotedId ? { id: quotedId } : undefined,
    reply: jest.fn(async () => {}),
    react: jest.fn(async () => {}),
});

let sock;
beforeEach(() => {
    rows.clear();
    jest.clearAllMocks();
    sock = { sendMessage: jest.fn(async () => ({ key: { id: 'MSG1' } })) };
    global.fetch = jest.fn(async () => ({ ok: true, status: 200, json: async () => ({ ok: true, message: 'Payment processed' }) }));
});

test('payment request messages the owner once and stores the message id', async () => {
    expect(await billing.sendPaymentRequest(sock, request)).toEqual({ messageId: 'MSG1', reused: false });
    expect(sock.sendMessage).toHaveBeenCalledWith(OWNER, { text: expect.stringContaining('Rp 50.137') });
    expect(sock.sendMessage.mock.calls[0][1].text).toContain('balas pesan ini dengan "ya"');

    expect(await billing.sendPaymentRequest(sock, request)).toEqual({ messageId: 'MSG1', reused: true });
    expect(sock.sendMessage).toHaveBeenCalledTimes(1);
});

test('"ya" reply posts a signed confirmation and marks the request confirmed', async () => {
    await billing.sendPaymentRequest(sock, request);
    const m = replyMessage('Ya ');

    expect(await billing.handleOwnerReply(m)).toBe(true);

    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://backend.test/api/zapota/payment/confirm');
    expect(JSON.parse(init.body)).toEqual({ reference: 'ZQ-INV-1', amount: 50137, message_id: 'MSG1', confirmed_by: OWNER });
    expect(init.headers['X-Signature']).toBe(crypto.createHmac('sha256', 'billing-secret').update(init.body).digest('hex'));
    expect(rows.get('ZQ-INV-1').status).toBe('confirmed');
    expect(m.reply).toHaveBeenCalledWith(expect.stringContaining('PEMBAYARAN DIKONFIRMASI'));

    const again = replyMessage('ya');
    expect(await billing.handleOwnerReply(again)).toBe(true);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(again.reply).toHaveBeenCalledWith(expect.stringContaining('sudah dikonfirmasi'));
});

test('backend rejection keeps the request pending so the owner can retry', async () => {
    await billing.sendPaymentRequest(sock, request);
    global.fetch.mockResolvedValueOnce({ ok: false, status: 422, json: async () => ({ ok: false, message: 'Amount mismatch' }) });
    const m = replyMessage('ya');

    expect(await billing.handleOwnerReply(m)).toBe(true);

    expect(rows.get('ZQ-INV-1')).toMatchObject({ status: 'pending', lastError: 'Amount mismatch' });
    expect(m.reply).toHaveBeenCalledWith(expect.stringContaining('Amount mismatch'));
});

test('other replies and unrelated messages fall through to the pipeline', async () => {
    await billing.sendPaymentRequest(sock, request);

    expect(await billing.handleOwnerReply(replyMessage('tidak'))).toBe(false);
    expect(await billing.handleOwnerReply(replyMessage('ya', null))).toBe(false);
    expect(await billing.handleOwnerReply(replyMessage('ya', 'OTHER'))).toBe(false);
    expect(global.fetch).not.toHaveBeenCalled();
});
