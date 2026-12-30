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

/** Map whose keys belong to the current bot; iterating still covers every bot. */
export class ScopedMap extends Map {
    get(key) {
        return super.get(scopedKey(key));
    }
    set(key, value) {
        return super.set(scopedKey(key), value);
    }
    has(key) {
        return super.has(scopedKey(key));
    }
    delete(key) {
        return super.delete(scopedKey(key));
    }
}
