import { env } from '../config/env.js';

// Klien API Sakura WireGuard (https://sakura.irengcloud.com/docs).
// Semua endpoint integrasi butuh API key: buat di Panel Sakura → API Key, isi SAKURA_API_KEY di .env.
const BASE_URL = (env.SAKURA_API_URL || 'https://sakura.irengcloud.com').replace(/\/+$/, '');

const FRIENDLY = {
    401: 'API key Sakura tidak valid atau sudah dicabut (cek SAKURA_API_KEY)',
    404: 'ID permintaan tidak ditemukan',
};

/**
 * Panggil endpoint Sakura. Tanpa body → GET, dengan body → POST JSON.
 * Melempar Error dengan pesan yang bisa langsung ditampilkan ke user/owner.
 */
export async function sakuraRequest(path, body) {
    if (!env.SAKURA_API_KEY) {
        throw new Error('SAKURA_API_KEY belum diisi di .env');
    }
    const res = await fetch(`${BASE_URL}${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
            'Content-Type': 'application/json',
            'X-Sakura-Key': env.SAKURA_API_KEY,
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(15_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || data.ok === false) {
        const err = new Error(FRIENDLY[res.status] || data.error || `HTTP ${res.status}`);
        err.status = res.status;
        throw err;
    }
    return data;
}

export const createWgRequest = (name, whatsapp, userJid) =>
    sakuraRequest('/api/wg/request', { name, whatsapp, userJid });
export const approveWgRequest = (id) => sakuraRequest('/api/wg/approve', { id });
export const rejectWgRequest = (id) => sakuraRequest('/api/wg/reject', { id });
export const getWgRequest = (id) => sakuraRequest(`/api/wg/request?id=${encodeURIComponent(id)}`);
