/**
 * IrengCloud payment requests sent to the owner. The owner replies "ya" to the
 * message (messageId) once the transfer shows up in the merchant mutation list.
 *   status: pending | confirming | confirmed
 */
export const up = async (knex) => {
    await knex.schema.createTable('billing_requests', (table) => {
        table.increments('id').primary();
        table.string('reference').notNullable().unique();
        table.string('externalId').notNullable();
        table.integer('amount').notNullable();
        table.integer('baseAmount').notNullable();
        table.integer('uniqueCode').notNullable();
        table.string('messageId').nullable().unique();
        table.string('chat').nullable();
        table.string('status').notNullable().defaultTo('pending');
        table.string('confirmedBy').nullable();
        table.text('lastError').nullable();
        table.dateTime('createdAt').notNullable().defaultTo(knex.fn.now());
        table.dateTime('updatedAt').notNullable().defaultTo(knex.fn.now());
    });
};

export const down = async (knex) => {
    await knex.schema.dropTableIfExists('billing_requests');
};
