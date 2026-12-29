import { getKnex } from '../knexInstance.js';

const TABLE = 'billing_requests';

export const billingRequestRepo = {
    table: TABLE,

    async findByReference(reference) {
        return (await getKnex()(TABLE).where({ reference }).first()) || null;
    },

    async findByMessageId(messageId) {
        if (!messageId) return null;
        return (await getKnex()(TABLE).where({ messageId }).first()) || null;
    },

    /** Insert or refresh the request for a reference (amount may change on re-issue). */
    async upsert({ reference, externalId, amount, baseAmount, uniqueCode }) {
        const now = new Date();
        const existing = await this.findByReference(reference);
        if (existing) {
            await getKnex()(TABLE)
                .where({ reference })
                .update({ externalId, amount, baseAmount, uniqueCode, updatedAt: now });
        } else {
            await getKnex()(TABLE).insert({
                reference,
                externalId,
                amount,
                baseAmount,
                uniqueCode,
                status: 'pending',
                createdAt: now,
                updatedAt: now,
            });
        }
        return this.findByReference(reference);
    },

    async update(reference, fields) {
        await getKnex()(TABLE)
            .where({ reference })
            .update({ ...fields, updatedAt: new Date() });
        return this.findByReference(reference);
    },

    /** Atomically move pending → confirming; false when another reply got there first. */
    async claim(reference) {
        const changed = await getKnex()(TABLE)
            .where({ reference, status: 'pending' })
            .update({ status: 'confirming', updatedAt: new Date() });
        return changed > 0;
    },
};
