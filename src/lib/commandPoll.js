import NodeCache from 'node-cache';
import { settings } from '../config/settings.js';
import { pickedOption } from './pollVote.js';

// shortcut: kept in memory, so polls stop working after a restart; store them if they must survive one.
const polls = new NodeCache({ stdTTL: 600, useClones: false });

// People tap polls for fun; without a cap every tap is a reply or a group setting change.
const MAX_TAPS = 3;

/**
 * Send a poll whose options run commands when tapped.
 * @param {Record<string, string>} choices option label -> command without prefix
 * @returns {Promise<boolean>} false when this transport can't read votes (send text instead)
 */
export const sendCommandPoll = async (sock, m, question, choices) => {
    if (sock.transport !== 'zapo') return false;
    const { key } = await sock.sendMessage(m.chat, {
        poll: {
            name: `${question}\n(berlaku 10 menit)`,
            values: Object.keys(choices),
            selectableCount: 1,
        },
    });
    polls.set(key.id, { choices, taps: new Map() });
    return true;
};

/**
 * Prefixed command behind a poll vote, or null when the vote is not for a command
 * poll or the voter used up their taps on it.
 */
export const commandFromVote = (update, voter) => {
    const poll = polls.get(update?.pollCreationMessageKey?.id ?? '');
    const option = poll && pickedOption(update, Object.keys(poll.choices));
    if (!option) return null;
    const taps = (poll.taps.get(voter) || 0) + 1;
    poll.taps.set(voter, taps);
    return taps <= MAX_TAPS ? `${settings.prefix}${poll.choices[option]}` : null;
};
