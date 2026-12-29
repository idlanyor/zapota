import { buildDemoOrder } from '../src/wa/orderBuilder.js';
import { proto } from 'zapo-js/proto';
import { jest } from '@jest/globals';
import testButton from '../src/commands/owner/testbutton.js';
import { attachListMessageCompat } from '../src/lib/listMessageCompat.js';

describe('testbutton command', () => {
    const makeMessage = (overrides = {}) => ({
        isGroup: false,
        chat: 'owner@lid',
        chatAlt: '628123@s.whatsapp.net',
        reply: jest.fn(),
        ...overrides,
    });

    test('is registered as an owner-only command', () => {
        expect(testButton).toMatchObject({
            name: 'testbutton',
            aliases: expect.arrayContaining(['buttondemo', 'demobutton']),
            category: 'Owner',
        });
    });

    test('sends all button types to the alternate JID in private chat', async () => {
        const sock = { sendInteractiveButtons: jest.fn().mockResolvedValue({}) };
        const message = makeMessage();

        await testButton.execute(sock, message, []);

        expect(sock.sendInteractiveButtons).toHaveBeenCalledTimes(1);
        const [target, payload, options] = sock.sendInteractiveButtons.mock.calls[0];
        expect(target).toBe(message.chatAlt);
        expect(payload.interactiveButtons.map((button) => button.name)).toEqual([
            'quick_reply',
            'cta_url',
            'cta_copy',
            'cta_call',
        ]);
        expect(options).toEqual({ quoted: message });
    });

    test('sends the selected button type to the current group', async () => {
        const sock = { sendInteractiveButtons: jest.fn().mockResolvedValue({}) };
        const message = makeMessage({
            isGroup: true,
            chat: '120363000000000000@g.us',
            chatAlt: undefined,
        });

        await testButton.execute(sock, message, ['reply']);

        const [target, payload] = sock.sendInteractiveButtons.mock.calls[0];
        expect(target).toBe(message.chat);
        expect(payload.interactiveButtons).toHaveLength(1);
        expect(payload.interactiveButtons[0].name).toBe('quick_reply');
    });

    test('uses the native Zapo send path in a group', async () => {
        const sock = {
            transport: 'zapo',
            sendMessage: jest.fn().mockResolvedValue({}),
            sendInteractiveButtons: jest.fn(),
        };
        const message = makeMessage({
            isGroup: true,
            chat: '120363000000000000@g.us',
            chatAlt: undefined,
        });

        await testButton.execute(sock, message, ['reply']);

        expect(sock.sendInteractiveButtons).not.toHaveBeenCalled();
        expect(sock.sendMessage).toHaveBeenCalledWith(
            message.chat,
            expect.objectContaining({
                interactiveMessage: expect.objectContaining({
                    nativeFlowMessage: expect.objectContaining({
                        messageVersion: 1,
                        buttons: [expect.objectContaining({ name: 'quick_reply' })],
                    }),
                }),
            }),
            { quoted: message }
        );
    });

    test('order sends a standalone demo with matching IDR totals and no payment destination', async () => {
        const sock = { transport: 'zapo', sendMessage: jest.fn() };
        const m = makeMessage();
        await testButton.execute(sock, m, ['order']);
        const [jid, body] = sock.sendMessage.mock.calls[0];
        expect(jid).toBe(m.chatAlt);
        const { interactiveMessage } = proto.Message.decode(proto.Message.encode(body).finish());
        expect(interactiveMessage.footer.text).toContain('Jangan lakukan pembayaran');
        const { buttons } = interactiveMessage.nativeFlowMessage;
        expect(buttons).toHaveLength(1);
        expect(buttons[0].name).toBe('review_and_pay');
        const params = JSON.parse(buttons[0].buttonParamsJson);
        expect(params).toMatchObject({
            currency: 'IDR',
            payment_configuration: '',
            payment_type: '',
            reference_id: expect.stringMatching(/^DEMO-/),
        });
        const total = params.order.items.reduce(
            (sum, i) => sum + (i.quantity * i.amount.value) / i.amount.offset,
            0
        );
        expect(total).toBe(38000);
        expect(params.total_amount.value / params.total_amount.offset).toBe(total);
        expect(params.order.subtotal).toEqual(params.total_amount);
    });

    test('rejects an unknown test mode without sending buttons', async () => {
        const sock = { sendInteractiveButtons: jest.fn() };
        const message = makeMessage();

        await testButton.execute(sock, message, ['unknown']);

        expect(sock.sendInteractiveButtons).not.toHaveBeenCalled();
        expect(message.reply).toHaveBeenCalledWith(
            'Mode tidak valid. Pakai: order, payment, form [ID Flow], rich, list, reply, url, copy, call, atau all'
        );
    });

    test('does not duplicate native-flow companion nodes on Zapo group sends', async () => {
        const sock = {
            transport: 'zapo',
            user: { id: 'bot@s.whatsapp.net' },
            sendMessage: jest.fn(),
            relayMessage: jest.fn().mockResolvedValue({}),
        };
        attachListMessageCompat(sock);

        await sock.sendInteractiveButtons('120363000000000000@g.us', {
            text: 'Button test',
            interactiveButtons: [
                {
                    name: 'quick_reply',
                    buttonParamsJson: JSON.stringify({ display_text: 'Ping', id: '.ping' }),
                },
            ],
        });

        expect(sock.relayMessage).toHaveBeenCalledTimes(1);
        expect(sock.relayMessage.mock.calls[0][2].additionalNodes).toEqual([]);
    });
});

describe('form_message', () => {
    test('uses quick replies without an ID and echoes the selected rating', async () => {
        const sock = { transport: 'zapo', sendMessage: jest.fn() };
        const m = { chat: 'room@g.us', isGroup: true, reply: jest.fn() };
        await testButton.execute(sock, m, ['form']);
        const buttons =
            sock.sendMessage.mock.calls[0][1].interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons.map((b) => b.name)).toEqual(['quick_reply', 'quick_reply', 'quick_reply']);
        for (const button of buttons) {
            const params = JSON.parse(button.buttonParamsJson);
            await testButton.execute(sock, m, params.id.split(' ').slice(1));
            expect(m.reply).toHaveBeenLastCalledWith('Pilihan demo kamu: ' + params.display_text);
        }
    });
    test('isolates a supplied Flow ID', async () => {
        const sock = { transport: 'zapo', sendMessage: jest.fn() };
        const id = '12345678901234567890';
        await testButton.execute(sock, { chat: 'owner@lid' }, ['form', id]);
        const buttons =
            sock.sendMessage.mock.calls[0][1].interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons).toHaveLength(1);
        expect(buttons[0].name).toBe('form_message');
        expect(JSON.parse(buttons[0].buttonParamsJson).flow_id).toBe(id);
    });
    test('rejects invalid Flow IDs', async () => {
        const reply = jest.fn();
        await testButton.execute({}, { chat: 'owner@lid', reply }, ['form', 'abc']);
        expect(reply).toHaveBeenCalled();
    });
});

describe('demo order status', () => {
    const makeSock = () => ({ transport: 'zapo', sendMessage: jest.fn() });
    const chat = { chat: 'room@g.us', isGroup: true, sender: 'owner', reply: jest.fn() };
    const send = async (sock, ...args) => {
        await testButton.execute(sock, chat, ['order', ...args]);
        const body = sock.sendMessage.mock.calls.at(-1)[1];
        const { interactiveMessage } = proto.Message.decode(proto.Message.encode(body).finish());
        const [button] = interactiveMessage.nativeFlowMessage.buttons;
        return { name: button.name, params: JSON.parse(button.buttonParamsJson) };
    };
    test('updates and comparison cards share the latest demo ID only', async () => {
        const sock = makeSock();
        const demo = await send(sock);
        for (const status of ['processing', 'shipped', 'completed', 'canceled']) {
            const update = await send(sock, status);
            expect(update.name).toBe('order_status');
            expect(update.params.reference_id).toBe(demo.params.reference_id);
            expect(update.params.order.status).toBe(status);
            expect(update.params.payment_status).toBeUndefined();
        }
        const card = await send(sock, 'shipped', 'card');
        expect(card.name).toBe('review_and_pay');
        expect(card.params.reference_id).toBe(demo.params.reference_id);
        expect(card.params.order.items).toEqual(demo.params.order.items);
        expect(card.params.order.status).toBe('shipped');
        expect((await send(sock)).params.reference_id).not.toBe(demo.params.reference_id);
    });
    test('cannot target a different chat, sender, or arbitrary ID', async () => {
        const sock = makeSock();
        await send(sock);
        await testButton.execute(sock, { ...chat, chat: 'other@g.us' }, ['order', 'processing']);
        await testButton.execute(sock, { ...chat, sender: 'other' }, ['order', 'processing']);
        await testButton.execute(sock, chat, ['order', 'processing', 'external']);
        expect(sock.sendMessage).toHaveBeenCalledTimes(1);
    });
    test('failed initial send leaves no order to update', async () => {
        const sock = makeSock();
        sock.sendMessage.mockRejectedValueOnce(new Error('offline'));
        await expect(send(sock)).rejects.toThrow('offline');
        await testButton.execute(sock, chat, ['order', 'shipped']);
        expect(sock.sendMessage).toHaveBeenCalledTimes(1);
    });
});

test('payment_info is isolated from the active order and has no payment destination', async () => {
    const sock = { transport: 'zapo', sendMessage: jest.fn() };
    const m = { chat: 'room@g.us', isGroup: true, sender: 'owner' };
    for (const args of [['order'], ['payment'], ['order', 'processing']])
        await testButton.execute(sock, m, args);
    const [order, payment, update] = sock.sendMessage.mock.calls.map(([, body]) => {
        const { interactiveMessage } = proto.Message.decode(proto.Message.encode(body).finish());
        const buttons = interactiveMessage.nativeFlowMessage.buttons;
        expect(buttons).toHaveLength(1);
        return { name: buttons[0].name, params: JSON.parse(buttons[0].buttonParamsJson) };
    });
    expect(payment.name).toBe('payment_info');
    expect(payment.params).toEqual({
        reference_id: expect.stringMatching(/^DEMO-/),
        currency: 'IDR',
        total_amount: { value: 3800000, offset: 100 },
        payment_settings: [],
    });
    expect(payment.params.reference_id).not.toBe(order.params.reference_id);
    expect(update.params.reference_id).toBe(order.params.reference_id);
});

test('demo order builder rejects invalid quantities and unsafe totals', () => {
    const item = { id: 'A', name: 'Tea', price: 1000, quantity: 1 };
    expect(() => buildDemoOrder([])).toThrow();
    expect(() => buildDemoOrder([{ ...item, quantity: -1 }])).toThrow();
    expect(() => buildDemoOrder([{ ...item, price: Number.MAX_SAFE_INTEGER }])).toThrow();
});
