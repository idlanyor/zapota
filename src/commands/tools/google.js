import axios from 'axios';
import * as cheerio from 'cheerio';

// Engine pool adapted from Neko-Router (src/services/tools.ts): try engines in turn, put a blocked
// one on cooldown so later searches skip it, cache answers. Bing is our extra last resort.
const LYNX = 'Lynx/2.8.9rel.1 libwww-FM/2.14 SSL-MM/1.4.1 OpenSSL/1.0.2k-fips';
const BROWSER =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/128.0.0.0 Safari/537.36';
const text = (el) => el.text().replace(/\s+/g, ' ').trim();

const get = async (url, params, ua, referer) => {
    const res = await axios.get(url, {
        params,
        headers: { 'User-Agent': ua, Referer: referer, 'Accept-Language': 'en-US,en;q=0.9,id;q=0.8' },
        timeout: 15000,
        validateStatus: () => true,
    });
    if (res.status !== 200) throw new Error(`HTTP ${res.status}`);
    if (/anomaly-modal|challenge-form|bots use DuckDuckGo|g-recaptcha/i.test(res.data)) {
        throw new Error('challenge');
    }
    return cheerio.load(res.data);
};

const ddgUrl = (href) => {
    try {
        const u = new URL(href, 'https://duckduckgo.com');
        return u.searchParams.get('uddg') || u.toString();
    } catch {
        return null;
    }
};

const ENGINES = [
    {
        name: 'duckduckgo-lite',
        run: async (q) => {
            const $ = await get('https://lite.duckduckgo.com/lite/', { q, kl: 'wt-wt' }, LYNX, 'https://lite.duckduckgo.com/lite/');
            return $('a.result-link')
                .map((_, a) => {
                    const row = $(a).closest('tr');
                    const snippet = text(row.find('.result-snippet')) || text(row.next().find('.result-snippet'));
                    return { title: text($(a)), url: ddgUrl($(a).attr('href')), snippet };
                })
                .get();
        },
    },
    {
        name: 'duckduckgo-html',
        run: async (q) => {
            const $ = await get('https://html.duckduckgo.com/html/', { q, kl: 'wt-wt' }, LYNX, 'https://lite.duckduckgo.com/lite/');
            return $('a.result__a')
                .map((_, a) => ({
                    title: text($(a)),
                    url: ddgUrl($(a).attr('href')),
                    snippet: text($(a).closest('.result').find('.result__snippet')),
                }))
                .get();
        },
    },
    {
        name: 'yahoo',
        run: async (q) => {
            const $ = await get('https://search.yahoo.com/search', { p: q }, BROWSER, 'https://search.yahoo.com/');
            return $('.algo')
                .map((_, el) => {
                    const a = $(el).find('h3 a[href]').first();
                    const href = a.attr('href') || '';
                    const ru = href.match(/\/RU=([^/]+)/i)?.[1];
                    return { title: text($(el).find('h3').first()), url: ru ? decodeURIComponent(ru) : href, snippet: text($(el).find('.compText').first()) };
                })
                .get();
        },
    },
    {
        name: 'bing',
        run: async (q) => {
            const $ = await get('https://www.bing.com/search', { q, setlang: 'id', adlt: 'strict' }, BROWSER, 'https://www.bing.com/');
            return $('li.b_algo')
                .map((_, el) => {
                    const a = $(el).find('h2 a').first();
                    // Bing wraps links as /ck/a?...&u=a1<base64url of the real URL>.
                    const u = new URL(a.attr('href'), 'https://www.bing.com').searchParams.get('u');
                    const url = u?.startsWith('a1') ? Buffer.from(u.slice(2), 'base64url').toString() : a.attr('href');
                    return { title: text(a), url, snippet: text($(el).find('.b_caption p, p').first()) };
                })
                .get();
        },
    },
];

const cooldown = new Map(); // engine name → timestamp until which it is skipped
const cache = new Map(); // query → { at, results }
const COOLDOWN_MS = 10 * 60_000;
const CACHE_MS = 5 * 60_000;

export const search = async (query) => {
    const key = query.toLowerCase();
    const hit = cache.get(key);
    if (hit && Date.now() - hit.at < CACHE_MS) return hit.results;

    const errors = [];
    for (const engine of ENGINES) {
        if ((cooldown.get(engine.name) || 0) > Date.now()) continue;
        try {
            const results = (await engine.run(query)).filter((r) => r.title && /^https?:/.test(r.url || ''));
            if (results.length) {
                cache.set(key, { at: Date.now(), results });
                if (cache.size > 200) cache.delete(cache.keys().next().value);
                return results;
            }
            errors.push(`${engine.name}: kosong`);
        } catch (err) {
            cooldown.set(engine.name, Date.now() + COOLDOWN_MS);
            errors.push(`${engine.name}: ${err.message}`);
        }
    }
    throw new Error(`semua mesin pencari gagal (${errors.join('; ')})`);
};

export default {
    name: 'google',
    aliases: ['search', 'cari'],
    description: 'Cari di web',
    category: 'Tools',
    execute: async (sock, m, args, text) => {
        if (!text) return m.reply('Mau cari apa?\nContoh: .google resep nasi goreng');
        try {
            const results = (await search(text)).slice(0, 6);
            await m.reply(
                `*Hasil pencarian:* ${text}\n\n` +
                    results.map((r, i) => `*${i + 1}. ${r.title}*\n${r.url}\n${r.snippet}`).join('\n\n')
            );
        } catch (err) {
            await m.reply(`Gagal mencari: ${err.message}`);
        }
    },
};
