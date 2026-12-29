// `.aisetting public on/off`: AI commands and mention replies are owner-only
// unless this is on. Defaults to false (closed to the public).
export const up = async (knex) => {
    if (await knex.schema.hasColumn('settings', 'aiPublic')) return;
    await knex.schema.alterTable('settings', (table) => {
        table.boolean('aiPublic').notNullable().defaultTo(false);
    });
};

export const down = async (knex) => {
    await knex.schema.alterTable('settings', (table) => {
        table.dropColumn('aiPublic');
    });
};
