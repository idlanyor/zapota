/**
 * Selling jadibot: the sub-bot's own name, QRIS orders and keyword replies.
 *   jadibot_orders.status: pending | expired (owner may still confirm) | paid
 */
export const up = async (knex) => {
    await knex.schema.alterTable('jadibots', (table) => {
        table.string('botName').nullable();
    });
    await knex.schema.createTable('jadibot_orders', (table) => {
        table.string('reference').primary();
        table.string('number').notNullable();
        table.integer('days').notNullable();
        table.integer('amount').notNullable();
        table.string('status').notNullable().defaultTo('pending');
        table.string('messageId').nullable();
        table.bigInteger('expiresAt').notNullable();
        table.bigInteger('paidAt').nullable();
        table.index('messageId', 'idx_jadibot_orders_message');
    });
    // A payment is recognised by its amount, so two open orders may never share one.
    await knex.raw(
        "CREATE UNIQUE INDEX uq_jadibot_orders_open_amount ON jadibot_orders(amount) WHERE status = 'pending'"
    );
    await knex.schema.createTable('jadibot_replies', (table) => {
        table.increments('id').primary();
        table.string('number').notNullable();
        table.string('keyword').notNullable();
        table.text('reply').notNullable();
        table.unique(['number', 'keyword']);
    });
};

export const down = async (knex) => {
    await knex.schema.dropTableIfExists('jadibot_replies');
    await knex.schema.dropTableIfExists('jadibot_orders');
    await knex.schema.alterTable('jadibots', (table) => {
        table.dropColumn('botName');
    });
};
