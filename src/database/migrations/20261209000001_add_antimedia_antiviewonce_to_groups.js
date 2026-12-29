export const up = async (knex) => {
    for (const col of ['antimedia', 'antiviewonce']) {
        if (!(await knex.schema.hasColumn('groups', col))) {
            await knex.schema.alterTable('groups', (t) => t.boolean(col).notNullable().defaultTo(false));
        }
    }
};

export const down = async (knex) => {
    await knex.schema.alterTable('groups', (t) => {
        t.dropColumn('antimedia');
        t.dropColumn('antiviewonce');
    });
};
