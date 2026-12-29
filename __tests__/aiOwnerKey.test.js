import { jest } from '@jest/globals';
import { generateAIResponse } from '../src/lib/ai.js';

const vars = {
    AI_AGENT_API_KEY: 'public-key',
    AI_AGENT_BASE_URL: 'https://public.example.test/v1',
    OWNER_AGENT_API_KEY: 'owner-key',
    OWNER_AGENT_BASE_URL: 'https://owner.example.test/v1',
};

test.each([
    ['owner uses the owner key', true, {}, 'owner-key', 'https://owner.example.test/v1/messages'],
    ['non-owner uses the public key', false, {}, 'public-key', 'https://public.example.test/v1/messages'],
    ['owner falls back to the public pair', true, { OWNER_AGENT_BASE_URL: '' }, 'public-key', 'https://public.example.test/v1/messages'],
])('%s', async (_, isOwner, overrides, key, url) => {
    const saved = { ...process.env };
    Object.assign(process.env, vars, overrides);
    const api = jest
        .spyOn(globalThis, 'fetch')
        .mockResolvedValue(Response.json({ content: [{ type: 'text', text: 'ok' }] }));
    try {
        await generateAIResponse({ prompt: 'hai', isOwner });
        expect(api.mock.calls[0][0]).toBe(url);
        expect(api.mock.calls[0][1].headers['x-api-key']).toBe(key);
    } finally {
        api.mockRestore();
        for (const name of Object.keys(vars)) {
            if (saved[name] === undefined) delete process.env[name];
            else process.env[name] = saved[name];
        }
    }
});
