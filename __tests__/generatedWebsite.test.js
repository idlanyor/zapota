import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { jest } from '@jest/globals';
import ai from '../src/commands/ai/ai.js';
import { generateWebsite } from '../src/lib/ai.js';
import { renderWebsiteLayout } from '../src/lib/websiteLayout.js';
import { publishGeneratedWebsite } from '../src/services/generatedWebsite.js';

const page = '<!doctype html><html><head><title>Test</title></head><body>Kanata</body></html>';

test('renders model-provided storefront copy as escaped HTML', () => {
    const html = renderWebsiteLayout({
        title: 'Kopi & Co',
        headline: 'Kopi Bubuk',
        intro: 'Seduh semaumu.',
        theme: 'warm',
        sections: [{ heading: 'Produk', text: '<script>alert(1)</script>' }],
    });
    expect(html).toContain('<title>Kopi &amp; Co</title>');
    expect(html).toContain('<h1>Kopi Bubuk</h1>');
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(html).not.toContain('<script>');
});

test('rejects website generation before the AI request for non-owners', async () => {
    const reply = jest.fn();
    await ai.execute({}, { isOwner: false, reply }, [], 'website Buat halaman tes');
    expect(reply).toHaveBeenCalledWith(expect.stringContaining('hanya tersedia untuk owner'));
    await expect(generateWebsite({ m: {}, prompt: 'Buat halaman tes' })).rejects.toThrow('owner');
});

test('retries a terminated website request with the same quoted HTML', async () => {
    const saved = { ...process.env };
    const api = jest
        .spyOn(globalThis, 'fetch')
        .mockRejectedValueOnce(new TypeError('terminated'))
        .mockResolvedValue(Response.json({ content: [] }));
    const log = jest.spyOn(console, 'error').mockImplementation(() => {});
    const reply = jest.fn(async () => {});
    process.env.AI_AGENT_API_KEY = 'test';
    process.env.AI_AGENT_BASE_URL = 'https://ai.example.test';

    try {
        await ai.execute(
            {},
            {
                isOwner: true,
                chat: 'owner@lid',
                quoted: { text: page },
                react: jest.fn(async () => {}),
                reply,
            },
            [],
            'coba buatkan web nya dengan tema biru'
        );
        expect(api).toHaveBeenCalledTimes(2);
        const [initial, body] = api.mock.calls.map(([, request]) => JSON.parse(request.body));
        expect(initial).toEqual({ ...body, stream: false });
        expect(body.stream).toBe(true);
        expect(reply).toHaveBeenCalledWith(expect.stringContaining('Aku coba lagi'));
        expect(body.tools).toBeUndefined();
        expect(body.messages[0].content[0].text).toBe('coba buatkan web nya dengan tema biru');
        expect(body.messages[0].content[1].text).toContain(page);
    } finally {
        api.mockRestore();
        log.mockRestore();
        for (const key of ['AI_AGENT_API_KEY', 'AI_AGENT_BASE_URL']) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    }
});

test('validates HTML and slugs and publishes each slug at most once', async () => {
    const directory = await mkdtemp(path.join(tmpdir(), 'kanata-sites-test-'));
    try {
        await expect(
            publishGeneratedWebsite({ slug: '../index', html: page }, { directory })
        ).rejects.toThrow('Slug');
        await expect(
            publishGeneratedWebsite({ slug: 'test', html: '<h1>Incomplete</h1>' }, { directory })
        ).rejects.toThrow('HTML lengkap');
        await expect(
            publishGeneratedWebsite(
                { slug: 'test', html: page + 'x'.repeat(96 * 1024) },
                { directory }
            )
        ).rejects.toThrow('96 KB');
        await expect(
            publishGeneratedWebsite({ slug: 'kanata-demo', html: page }, { directory })
        ).resolves.toBe('https://kanata.irengcloud.com/r/kanata-demo');
        await expect(
            publishGeneratedWebsite(
                { slug: 'kanata-demo', html: page.replace('Kanata', 'Replacement') },
                { directory }
            )
        ).rejects.toThrow('sudah dipakai');
        expect(await readdir(directory)).toEqual(['kanata-demo.html']);
        expect(await readFile(path.join(directory, 'kanata-demo.html'), 'utf8')).toBe(page);
    } finally {
        await rm(directory, { recursive: true, force: true });
    }
});

test('falls back to the template when the AI page is incomplete', async () => {
    const saved = { ...process.env };
    const api = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
            Response.json({ content: [{ type: 'text', text: '<!doctype html><html>' }] })
        )
        .mockResolvedValue(Response.json({ content: [{ type: 'text', text: 'bukan json' }] }));
    const onFallback = jest.fn();
    process.env.AI_AGENT_API_KEY = 'test';
    process.env.AI_AGENT_BASE_URL = 'https://ai.example.test';

    try {
        await expect(
            generateWebsite({ m: { isOwner: true }, prompt: 'Kedai kopi', onFallback })
        ).rejects.toThrow('konten website');
        expect(onFallback).toHaveBeenCalled();
        const [design, template] = api.mock.calls.map(([, request]) => JSON.parse(request.body));
        expect(design.system).toContain('arah desain');
        expect(template.system).toContain('JSON');
    } finally {
        api.mockRestore();
        for (const key of ['AI_AGENT_API_KEY', 'AI_AGENT_BASE_URL']) {
            if (saved[key] === undefined) delete process.env[key];
            else process.env[key] = saved[key];
        }
    }
});
