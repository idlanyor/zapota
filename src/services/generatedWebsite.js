import { createHash } from 'node:crypto';
import { link, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SITE_DIR = fileURLToPath(new URL('../../data/generated-sites/', import.meta.url));
const SITE_URL = 'https://kanata.irengcloud.com/r/';
const SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const MAX_HTML_BYTES = 96 * 1024;

export const findWebsiteDocument = (text) => {
    if (typeof text !== 'string') return null;
    const match = /<!doctype\s+html>\s*<html[\s>][\s\S]*<\/html>/i.exec(text);
    return match?.[0] ?? null;
};

export const publishGeneratedWebsite = async (
    { slug, html } = {},
    { directory = SITE_DIR, reuseIdentical = false } = {}
) => {
    if (typeof slug !== 'string' || slug.length > 63 || !SLUG.test(slug)) {
        throw new Error('Slug website tidak valid. Gunakan huruf kecil, angka, dan tanda hubung.');
    }
    if (typeof html !== 'string' || Buffer.byteLength(html) > MAX_HTML_BYTES) {
        throw new Error('Ukuran HTML melebihi batas 96 KB atau tidak valid.');
    }
    html = html.trim();
    if (findWebsiteDocument(html) !== html) {
        throw new Error(
            'AI belum menghasilkan dokumen HTML lengkap. Coba brief yang lebih ringkas.'
        );
    }

    await mkdir(directory, { recursive: true });
    const temporary = await mkdtemp(path.join(directory, '.publish-'));
    const target = path.join(directory, `${slug}.html`);
    try {
        const draft = path.join(temporary, 'page.html');
        await writeFile(draft, html, { mode: 0o644 });
        // A hard link publishes the complete file atomically without replacing an existing slug.
        await link(draft, target);
    } catch (error) {
        if (error.code !== 'EEXIST') throw error;
        if (!reuseIdentical || (await readFile(target, 'utf8')) !== html) {
            throw new Error(`Slug "${slug}" sudah dipakai. Pilih slug lain.`);
        }
    } finally {
        await rm(temporary, { recursive: true, force: true }).catch((error) => {
            console.warn('Could not remove generated website staging directory:', error.code);
        });
    }
    return `${SITE_URL}${slug}`;
};

export const publishReferencedWebsite = (html) => {
    const fingerprint = createHash('sha256').update(html).digest('hex').slice(0, 16);
    return publishGeneratedWebsite({ slug: `web-${fingerprint}`, html }, { reuseIdentical: true });
};
