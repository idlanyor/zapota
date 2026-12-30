/** The Kanata Core account behind a WhatsApp sender, and one-time links to log in to it. */
import crypto from 'node:crypto';
import logger from '../utils/logger.js';
import { resolveSenderInfo } from '../utils/phoneLookup.js';
import { attachIdentity, coreRequest, ensureUser, resolveUser } from './kanataCore.js';

export const WEB_URL = 'https://kanata.irengcloud.com';
export const LINK_TTL_MS = 5 * 60_000;

const isPhone = (value) => /^\d{8,15}$/.test(value || '');
const isPhoneJid = (value) => Boolean(value?.endsWith('@s.whatsapp.net'));

/** Find or create the sender's web account and attach every address they are known by. */
export const ensureWebAccount = async (m) => {
    const { canonicalJid, phoneNumber } = await resolveSenderInfo(m);

    let user = null;
    if (isPhone(phoneNumber)) user = await resolveUser(phoneNumber);
    if (!user && isPhoneJid(canonicalJid)) user = await resolveUser(canonicalJid);
    if (!user && m.sender) user = await resolveUser(m.sender);
    user ??= await ensureUser({
        value: isPhone(phoneNumber) ? phoneNumber : canonicalJid || m.sender,
        displayName: m.pushName || 'User',
        role: m.isOwner ? 'owner' : 'user',
    });
    if (!user) throw new Error('Gagal mendaftarkan user ke Core');

    if (m.isOwner && user.role !== 'owner') {
        await coreRequest('PATCH', `/v1/users/${user.id}`, { role: 'owner' });
        user.role = 'owner';
    }

    const identities = new Set(
        [
            isPhone(phoneNumber) && phoneNumber,
            isPhoneJid(canonicalJid) && canonicalJid,
            m.sender,
            m.key?.participantAlt,
            m.key?.remoteJidAlt,
            m.chatAlt,
        ].filter((value) => value && typeof value === 'string')
    );
    for (const value of identities) {
        try {
            await attachIdentity({
                userId: user.id,
                value,
                isPrimary: value === phoneNumber,
                claim: true,
            });
        } catch (e) {
            logger.warn(`Gagal attach identity ${value} ke user ${user.id}: ${e.message}`);
        }
    }
    // A LID is digits too: only a real phone address may act as the jadibot number.
    return { user, phoneNumber, phone: isPhoneJid(canonicalJid) ? phoneNumber : null };
};

/** token → { data, expiresAt }. In memory: a restart only means asking for a new link. */
const links = new Map();

/** One-time login link for this account; an older link of the same account stops working. */
export const createLoginLink = ({ user, phone }, now = Date.now()) => {
    for (const [token, link] of links) {
        if (link.expiresAt <= now || link.data.userId === user.id) links.delete(token);
    }
    const token = crypto.randomBytes(32).toString('base64url');
    links.set(token, {
        expiresAt: now + LINK_TTL_MS,
        data: {
            userId: user.id,
            username: user.display_name || phone || 'User',
            phone,
            isOwner: user.role === 'owner',
        },
    });
    return `${WEB_URL}/login.php?token=${token}`;
};

/** Account behind a link, or null. `consume` makes it unusable afterwards. */
export const readLoginLink = (token, { consume = false, now = Date.now() } = {}) => {
    const link = links.get(token);
    if (!link || link.expiresAt <= now) return null;
    if (consume) links.delete(token);
    return link.data;
};
