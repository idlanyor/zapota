import { jest } from '@jest/globals';

const generateTextOnly = jest.fn(async () => 'ringkasan');
const sendAiRichReply = jest.fn(async () => {});
jest.unstable_mockModule('../src/lib/ai.js', () => ({ generateTextOnly }));
jest.unstable_mockModule('../src/wa/aiRich.js', () => ({
    sendAiRichReply,
    withTyping: (_sock, _jid, task) => task(),
}));
const { default: rangkum } = await import('../src/commands/ai/rangkum.js');
const { postDailySummary } = await import('../src/services/groupSummary.js');
const { buildTranscript, resolveCitations } = await import('../src/lib/chatTranscript.js');

const GROUP = '120363410406145654@g.us';
const at = Date.UTC(2026, 11, 28, 5, 0);
const entry = (id, message, extra = {}) => ({
    id,
    fromMe: false,
    sender: '1234567@lid',
    name: 'Budi',
    timestampMs: at,
    message,
    ...extra,
});

const setup = (m = {}) => ({
    sock: { chatHistory: jest.fn(async () => [entry('a', { conversation: 'server mati' })]) },
    m: { id: 'cmd', chat: GROUP, isGroup: true, isOwner: true, reply: jest.fn(), react: jest.fn(async () => {}), ...m },
});

beforeEach(() => jest.clearAllMocks());

test('transcript keeps text, captions and replies, and drops deleted messages and stickers', () => {
    const lines = buildTranscript([
        entry('a', { conversation: 'halo\nsemua' }),
        entry('b', { imageMessage: { caption: 'struk' } }, { name: '' }),
        entry('c', {
            extendedTextMessage: {
                text: 'oke',
                contextInfo: { quotedMessage: { conversation: 'jadi besok?' } },
            },
        }),
        entry('d', { conversation: 'rahasia' }),
        entry('e', { stickerMessage: {} }),
        entry('f', { protocolMessage: { type: 0, key: { id: 'd' } } }),
    ]);
    expect(lines.map(({ line }) => line.replace(/\[\d.*?\] /, ''))).toEqual([
        '#1 Budi: halo semua',
        '#2 Anggota 4567: [gambar] struk',
        '#3 Budi (membalas "jadi besok?"): oke',
    ]);
});

test('citations become times and the links from the message, even past the cut', () => {
    const messages = buildTranscript([
        entry('a', { conversation: `${'x'.repeat(600)} https://a.test/x?q=1.` }),
        entry('b', { conversation: 'oke' }, { name: 'Sari' }),
    ]);
    messages[0].time = '27/12, 23.50';
    messages[1].time = '28/12, 00.10';
    expect(
        resolveCitations('Poin satu [#1, #2].\nPoin dua [#2, #2]\nNgarang [#99]', messages)
    ).toBe(
        'Poin satu _(27/12, 23.50; 00.10)_ [sumber](https://a.test/x?q=1).\nPoin dua _(00.10)_\nNgarang'
    );
});

test('hours and question are read from the arguments', async () => {
    const { sock, m } = setup();
    await rangkum.execute(sock, m, ['6jam', 'kenapa', 'server?']);
    const { sinceMs } = sock.chatHistory.mock.calls[0][1];
    expect(Math.round((Date.now() - sinceMs) / 3_600_000)).toBe(6);
    const { prompt } = generateTextOnly.mock.calls[0][0];
    expect(prompt).toContain('Budi: server mati');
    expect(prompt).toContain('Permintaan: kenapa server?');
    expect(sendAiRichReply).toHaveBeenCalled();
});

test.each([
    ['another group with a non-owner', { chat: '1@g.us', isOwner: false }],
    ['a private chat with a non-owner', { chat: '2@lid', isGroup: false, isOwner: false }],
])('the chat is not shown in %s', async (_name, overrides) => {
    const { sock, m } = setup(overrides);
    await rangkum.execute(sock, m, []);
    expect(sock.chatHistory).not.toHaveBeenCalled();
    expect(m.reply).toHaveBeenCalled();
});

test("in another group the owner gets that group's own chat", async () => {
    const { sock, m } = setup({ chat: '1@g.us' });
    await rangkum.execute(sock, m, []);
    expect(sock.chatHistory).toHaveBeenCalledTimes(1);
    expect(sock.chatHistory).toHaveBeenCalledWith('1@g.us', expect.anything());
});

test('the owner can ask from a private chat', async () => {
    const { sock, m } = setup({ chat: '2@lid', isGroup: false });
    await rangkum.execute(sock, m, []);
    expect(sock.chatHistory).toHaveBeenCalledWith(GROUP, expect.anything());
    expect(generateTextOnly).toHaveBeenCalled();
});

test('the daily summary goes to the group, and a quiet day posts nothing', async () => {
    const { sock } = setup();
    await postDailySummary(sock);
    expect(sendAiRichReply).toHaveBeenCalledWith(
        sock,
        { chat: GROUP },
        expect.stringContaining('ringkasan')
    );

    sendAiRichReply.mockClear();
    sock.chatHistory.mockResolvedValue([]);
    await postDailySummary(sock);
    expect(sendAiRichReply).not.toHaveBeenCalled();
});

test('keys are masked and invisible characters in names removed', () => {
    const [{ line }] = buildTranscript([
        entry('a', { conversation: 'pakai sk-abc123def456ghi789jkl0 ya' }, { name: 'slv\u3164\u202E\u3164' }),
    ]);
    expect(line).toContain('] slv: pakai [kunci disensor] ya');
});
