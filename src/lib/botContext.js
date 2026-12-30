/**
 * Which bot the current message belongs to, for code that has no socket at hand.
 * Set once per incoming message; timers started while handling it inherit it.
 * Imports nothing, so settings and session stores can use it.
 */
import { AsyncLocalStorage } from 'node:async_hooks';

const storage = new AsyncLocalStorage();

/** Run `fn` as the bot described by `profile` (see botProfile.js). */
export const runAsBot = (profile, fn) => storage.run(profile, fn);

export const currentBot = () => storage.getStore();

/** Key for per-chat state, so two bots in the same chat never share it. */
export const scopedKey = (key) => {
    const bot = currentBot();
    return bot?.kind === 'sub' ? `${bot.id}|${key}` : key;
};
