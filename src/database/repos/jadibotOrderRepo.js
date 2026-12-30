import { getKnex } from '../knexInstance.js';
import { extendPremium } from './jadibotRepo.js';

const TABLE = 'jadibot_orders';

/** Unique codes added to the price, so a payment can be told apart by its amount. */
const MAX_CODE = 499;

export const jadibotOrderRepo = {
    /** The still-payable order of this number for this plan, if any. */
    async findOpen(number, days, now) {
        const row = await getKnex()(TABLE)
            .where({ number, days, status: 'pending' })
            .andWhere('expiresAt', '>', now)
            .first();
        return row ?? null;
    },

    /** Create an order whose amount no other open order or IrengCloud bill uses. */
    async create({ reference, number, days, price, expiresAt, now }) {
        return getKnex().transaction(async (trx) => {
            await trx(TABLE)
                .where({ status: 'pending' })
                .andWhere('expiresAt', '<=', now)
                .update({ status: 'expired' });
            const range = [price + 1, price + MAX_CODE];
            const taken = new Set([
                ...(await trx(TABLE)
                    .where({ status: 'pending' })
                    .whereBetween('amount', range)
                    .pluck('amount')),
                ...(await trx('billing_requests')
                    .whereNot({ status: 'confirmed' })
                    .whereBetween('amount', range)
                    .pluck('amount')),
            ]);
            const free = [];
            for (let a = range[0]; a <= range[1]; a++) if (!taken.has(a)) free.push(a);
            if (!free.length) throw new Error('Semua kode unik sedang terpakai');

            const amount = free[Math.floor(Math.random() * free.length)];
            const row = { reference, number, days, amount, status: 'pending', expiresAt };
            await trx(TABLE).insert(row);
            return row;
        });
    },

    /** Paid since `from`, and still payable at `now`. */
    async summary(from, now) {
        const db = getKnex();
        const paid = await db(TABLE)
            .where({ status: 'paid' })
            .andWhere('paidAt', '>=', from)
            .select('days', 'amount');
        const open = await db(TABLE)
            .where({ status: 'pending' })
            .andWhere('expiresAt', '>', now)
            .select('reference', 'number', 'amount');
        return { paid, open };
    },

    setMessageId: (reference, messageId) =>
        getKnex()(TABLE).where({ reference }).update({ messageId }),

    async findByReference(reference) {
        return (await getKnex()(TABLE).where({ reference }).first()) ?? null;
    },

    async findByMessageId(messageId) {
        return (await getKnex()(TABLE).where({ messageId }).first()) ?? null;
    },

    /** Whether any order that expired after `since` is still unpaid. */
    async hasUnpaid(since) {
        const row = await getKnex()(TABLE)
            .whereNot({ status: 'paid' })
            .andWhere('expiresAt', '>', since)
            .first('reference');
        return Boolean(row);
    },

    /**
     * The unpaid order that was open at `paidAt` with this exact amount. Null when
     * an IrengCloud bill may own the payment: the owner has to decide that one.
     */
    async findPayable(amount, paidAt, ttl) {
        const db = getKnex();
        const order = await db(TABLE)
            .where({ amount })
            .whereNot({ status: 'paid' })
            .andWhere('expiresAt', '>', paidAt)
            .andWhere('expiresAt', '<=', paidAt + ttl)
            .first();
        if (!order) return null;
        const bills = await db('billing_requests').where({ amount }).select('status', 'updatedAt');
        const createdAt = order.expiresAt - ttl;
        const shared = bills.some(
            (b) => b.status !== 'confirmed' || !(new Date(b.updatedAt).getTime() < createdAt)
        );
        return shared ? null : order;
    },

    /**
     * Mark an order paid and extend premium, both or neither.
     * Null when it was already paid, so a repeated notification adds no time.
     */
    async settle(reference, now) {
        return getKnex().transaction(async (trx) => {
            const claimed = await trx(TABLE)
                .where({ reference })
                .whereNot({ status: 'paid' })
                .update({ status: 'paid', paidAt: now });
            if (!claimed) return null;
            const order = await trx(TABLE).where({ reference }).first();
            const premiumUntil = await extendPremium(trx, { ...order, now });
            if (!premiumUntil) throw new Error(`Jadibot ${order.number} tidak ditemukan`);
            return { ...order, premiumUntil };
        });
    },
};
