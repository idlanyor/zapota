/** Which of our bots acts in a group when several of them are members. */
import { findParticipant, isAdminRole } from './groupRoles.js';
import { getBotProfile, mainSocket, prefixOf, subBotSockets } from './botProfile.js';
import { getCachedGroupMetadata, refreshGroupMetadata } from '../middlewares/group.js';

/** Last known main-bot identity, so the check still works while it reconnects. */
let lastMainUser = null;

export const mainBotUser = () => {
    const user = mainSocket()?.user;
    if (user?.id) lastMainUser = { id: user.id, lid: user.lid };
    return lastMainUser;
};

const groupParticipants = async (sock, jid) => {
    const cached = getCachedGroupMetadata(jid)?.data;
    if (cached?.participants?.length) return cached.participants;
    try {
        return (await refreshGroupMetadata(sock, jid))?.participants || [];
    } catch {
        return [];
    }
};

const hasMainBot = (participants) => {
    const main = mainBotUser();
    return Boolean(main && findParticipant(participants, main.id, main.lid));
};

/** Running premium sub-bots in the group: admins first, then a fixed order. */
const premiumBotsIn = (participants) =>
    subBotSockets()
        .map((sock) => ({
            sock,
            profile: getBotProfile(sock),
            member: findParticipant(participants, sock.user?.id, sock.user?.lid),
        }))
        .filter(({ profile, member }) => member && profile.tier === 'premium')
        .sort(
            (a, b) =>
                isAdminRole(b.member) - isAdminRole(a.member) ||
                a.profile.number.localeCompare(b.profile.number)
        );

/**
 * True when this sub-bot should answer in the group: the main bot is not there,
 * and no other sub-bot with the same prefix goes first.
 */
export const answersInGroup = async (sock, jid) => {
    const participants = await groupParticipants(sock, jid);
    if (hasMainBot(participants)) return false;
    const prefix = prefixOf(getBotProfile(sock));
    const first = premiumBotsIn(participants).find((bot) => prefixOf(bot.profile) === prefix);
    return !first || first.sock === sock;
};

/** The one bot that does automatic work in a group (schedule, welcome). Null when none is there. */
export const automaticBotFor = async (jid) => {
    for (const sock of [mainSocket(), ...subBotSockets()]) {
        if (!sock?.user) continue;
        const participants = await groupParticipants(sock, jid);
        if (!participants.length) continue;
        if (hasMainBot(participants)) return mainSocket();
        return premiumBotsIn(participants)[0]?.sock ?? null;
    }
    return null;
};
