export const up = (knex) =>
    knex.schema.alterTable('jadibots', (table) => {
        table.string('prefix').nullable();
    });

export const down = (knex) =>
    knex.schema.alterTable('jadibots', (table) => {
        table.dropColumn('prefix');
    });
