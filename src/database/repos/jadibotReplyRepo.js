import { getKnex } from '../knexInstance.js';

const TABLE = 'jadibot_replies';

export const jadibotReplyRepo = {
    list: (number) =>
        getKnex()(TABLE).where({ number }).orderBy('keyword').select('keyword', 'reply'),

    save: (number, keyword, reply) =>
        getKnex()(TABLE)
            .insert({ number, keyword, reply })
            .onConflict(['number', 'keyword'])
            .merge(['reply']),

    remove: (number, keyword) => getKnex()(TABLE).where({ number, keyword }).del(),
};
