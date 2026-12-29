import { randomUUID } from 'node:crypto';

export const orderStatuses = new Map([
    ['processing', 'Sedang diproses'],
    ['shipped', 'Dikirim'],
    ['completed', 'Selesai'],
    ['canceled', 'Dibatalkan'],
]);

// Input prices are whole rupiah. Keep payment destinations out of demo messages.
const amount = (rupiah) => {
    if (!Number.isSafeInteger(rupiah) || rupiah <= 0 || !Number.isSafeInteger(rupiah * 100))
        throw new RangeError('Expected a positive whole IDR amount');
    return { value: rupiah * 100, offset: 100 };
};

export const buildDemoOrder = (products) => {
    if (!Array.isArray(products) || !products.length) throw new TypeError('Missing order items');
    const items = products.map(({ id, name, quantity, price }) => {
        if (!id || !name || !Number.isSafeInteger(quantity) || quantity < 1)
            throw new TypeError('Invalid order item');
        return { retailer_id: id, name, quantity, amount: amount(price) };
    });
    const subtotal = amount(products.reduce((sum, p) => sum + p.quantity * p.price, 0));
    return {
        reference_id: 'DEMO-' + randomUUID(),
        type: 'physical-goods',
        currency: 'IDR',
        payment_configuration: '',
        payment_type: '',
        total_amount: subtotal,
        order: {
            status: 'pending',
            description: 'Simulasi Kanata, jangan dibayar.',
            items,
            subtotal,
        },
    };
};

const button = (name, params) => ({ name, buttonParamsJson: JSON.stringify(params) });

export const orderButton = (demo, status, card = false) => {
    if (!status) return button('review_and_pay', demo);
    if (!orderStatuses.has(status)) throw new RangeError('Unknown order status');
    const order = { status, description: 'Demo Kanata · ' + orderStatuses.get(status) };
    return card
        ? button('review_and_pay', { ...demo, order: { ...demo.order, ...order } })
        : button('order_status', { reference_id: demo.reference_id, order });
};

export const paymentInfoButton = ({ reference_id, currency, total_amount }) =>
    button('payment_info', { reference_id, currency, total_amount, payment_settings: [] });
