import { createHash } from 'node:crypto';

/** Option text picked in a decrypted poll vote, or null when the vote was withdrawn. */
export const pickedOption = (update, options) => {
    const [hash] = update.vote?.selectedOptions || [];
    if (!hash) return null;
    const picked = Buffer.from(hash);
    return (
        options.find((option) => createHash('sha256').update(option).digest().equals(picked)) ??
        null
    );
};
