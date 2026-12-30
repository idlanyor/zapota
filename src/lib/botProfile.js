/**
 * Which bot a socket belongs to: the main bot, or a user's sub-bot (jadibot).
 *
 * The message pipeline is shared by every socket; it asks this registry how
 * to treat a message instead of assuming there is only one bot. Sockets that
 * were never registered are the main bot.
 *
 * Kept free of heavy imports so pipeline steps and guards can use it.
 */
import path from 'node:path';
import { env } from '../config/env.js';
import { settings } from '../config/settings.js';

/**
 * @typedef {object} SubBotProfile
 * @property {'sub'} kind
 * @property {string} id         stable id used in caches (`sub:<number>`)
 * @property {string} number     linked phone number (digits)
 * @property {'free'|'premium'} tier
 * @property {string | null} botName        name chosen by the owner (premium)
 * @property {string | null} prefix         command prefix chosen by the owner (premium)
 * @property {Map<string, string>} replies  keyword → automatic reply (premium)
 * @property {Map<string, number>} repliedAt  last automatic reply per chat + keyword
 * @property {Set<string>} sentIds  ids of messages this socket sent itself
 * @property {(ts?: number) => void} [onActivity]
 */

export const MAIN_PROFILE = Object.freeze({ kind: 'main', id: 'main' });

/** Cap on remembered outgoing ids per sub-bot (oldest are forgotten first). */
const SENT_ID_LIMIT = 500;

const profiles = new WeakMap();
let getMainSocket = () => null;

/** @param {() => object | null} getter current main-bot socket */
export const setMainSocketGetter = (getter) => {
    getMainSocket = getter;
};

/** The main bot's socket, or null while it is disconnected. */
export const mainSocket = () => getMainSocket() || null;

let getSubBotSockets = () => [];

/** @param {() => object[]} getter sockets of the connected sub-bots */
export const setSubBotSocketsGetter = (getter) => {
    getSubBotSockets = getter;
};

export const subBotSockets = () => getSubBotSockets();

/**
 * Mark `sock` as a sub-bot. Its outgoing messages are recorded so the
 * pipeline can tell the bot's own replies apart from messages its owner
 * typed on their phone (both arrive with `fromMe`).
 *
 * @param {object} sock
 * @param {{ number: string, tier?: 'free'|'premium', botName?: string | null, prefix?: string | null, replies?: { keyword: string, reply: string }[], onActivity?: (ts?: number) => void }} info
 * @returns {SubBotProfile}
 */
export const registerSubBot = (
    sock,
    { number, tier = 'free', botName = null, prefix = null, replies = [], onActivity }
) => {
    /** @type {SubBotProfile} */
    const profile = {
        kind: 'sub',
        id: `sub:${number}`,
        number,
        tier,
        botName,
        prefix,
        replies: new Map(replies.map((r) => [r.keyword, r.reply])),
        repliedAt: new Map(),
        sentIds: new Set(),
        onActivity,
    };
    profiles.set(sock, profile);

    const remember = (result) => {
        const id = result?.key?.id;
        if (id) {
            profile.sentIds.add(id);
            if (profile.sentIds.size > SENT_ID_LIMIT) {
                profile.sentIds.delete(profile.sentIds.values().next().value);
            }
        }
        return result;
    };
    for (const method of ['sendMessage', 'relayMessage']) {
        const original = sock[method];
        if (typeof original !== 'function') continue;
        sock[method] = async (...args) => remember(await original.apply(sock, args));
    }
    return profile;
};

/** @returns {SubBotProfile | typeof MAIN_PROFILE} */
export const getBotProfile = (sock) => (sock && profiles.get(sock)) || MAIN_PROFILE;

export const isSubBot = (sock) => getBotProfile(sock).kind === 'sub';

/** True when `id` is a message this sub-bot sent itself (not its owner). */
export const sentBySubBot = (sock, id) => {
    const profile = getBotProfile(sock);
    return profile.kind === 'sub' && Boolean(id) && profile.sentIds.has(id);
};

/** Banner a premium owner uploaded for their menu (may not exist). */
export const subBotBannerPath = (number) => path.resolve('data/jadibot-banner', `${number}.jpg`);

/** Name shown to users: the sub-bot's own name while premium, else the main bot's. */
export const botNameOf = (sock) => {
    const profile = getBotProfile(sock);
    return (profile.tier === 'premium' && profile.botName) || settings.botName;
};

/** Command prefix of a bot: its own while premium, else the main bot's. */
export const prefixOf = (profile) =>
    (profile.tier === 'premium' && profile.prefix) || env.BOT_PREFIX || '.';

/** Lowercase words separated by single spaces, so punctuation never blocks a match. */
export const normalizeKeyword = (text) =>
    String(text ?? '')
        .toLowerCase()
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean)
        .join(' ');

/**
 * Keyword found in `text`: anywhere as whole words, or as the entire message
 * when `exact` (groups, where a loose match would interrupt conversations).
 * The longest keyword wins.
 */
export const matchKeyword = (keywords, text, { exact = false } = {}) => {
    const words = ` ${normalizeKeyword(text)} `;
    return [...keywords]
        .sort((a, b) => b.length - a.length)
        .find((k) => (exact ? words === ` ${k} ` : words.includes(` ${k} `)));
};
