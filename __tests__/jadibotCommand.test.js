import { afterEach, beforeEach, expect, jest, test } from '@jest/globals';

const service = {
    describe: jest.fn(),
    confirmOrder: jest.fn(async (ref) => `ok ${ref}`),
    requestPairing: jest.fn(async () => ({ ok: true, code: 'ABCD1234' })),
    setName: jest.fn(async (_, name) => name || null),
    listReplies: jest.fn(async () => [{ keyword: 'harga', reply: 'Mulai Rp10.000' }]),
};
jest.unstable_mockModule('../src/services/jadibotService.js', () => ({
    jadibotService: service,
    JADIBOT: {
        PLANS: { 7: 5000, 30: 15000 },
        PREMIUM_DAYS: 30,
        MAX_REPLIES: 10,
        MAX_NAME_LENGTH: 30,
        PAIRING_TIMEOUT_MS: 180_000,
        ORDER_TTL_MS: 3_600_000,
    },
}));
jest.unstable_mockModule('../src/services/walletService.js', () => ({ getBalance: async () => 0 }));
jest.unstable_mockModule('../src/services/qrisService.js', () => ({ getQrBuffer: jest.fn() }));
jest.unstable_mockModule('../src/utils/phoneLookup.js', () => ({
    resolveSenderInfo: async () => ({
        canonicalJid: '628000000004@s.whatsapp.net',
        phoneNumber: '628000000004',
    }),
}));
const { default: command } = await import('../src/commands/jadibot/jadibot.js');

let sock;
let m;
const run = (line = '') => command.execute(sock, m, line.split(' ').filter(Boolean), line);
/** Every command the last message's buttons and list rows would send. */
const ids = () =>
    sock.sendMessage.mock.calls.at(-1)[1].interactiveButtons.flatMap((b) => {
        const params = JSON.parse(b.buttonParamsJson);
        return (
            params.sections?.flatMap((s) => s.rows.map((r) => r.id)) ??
            params.id ??
            params.copy_code
        );
    });

beforeEach(() => {
    sock = { sendMessage: jest.fn(async () => ({})) };
    m = { chat: 'c', sender: 's', reply: jest.fn(), react: jest.fn() };
});
afterEach(() => jest.clearAllMocks());

test('the menu offers only what this user can do now', async () => {
    service.describe.mockResolvedValue(null);
    await run();
    expect(ids()).toEqual([
        '.jadibot pair',
        '.jadibot status',
        '.jadibot premium qris 7',
        '.jadibot premium qris 30',
        '.jadibot help',
    ]);
    expect(service.requestPairing).not.toHaveBeenCalled();

    service.describe.mockResolvedValue({ tier: 'premium', live: 'open', premiumUntil: new Date() });
    await run();
    expect(ids()).toEqual(
        expect.arrayContaining([
            '.stopjadibot',
            '.jadibot nama',
            '.jadibot banner',
            '.jadibot reply',
        ])
    );
    expect(ids()).not.toContain('.jadibot pair');
});

test('the pairing code never depends on buttons', async () => {
    await run('pair');
    expect(m.reply).toHaveBeenCalledWith(expect.stringContaining('ABCD-1234'));
    expect(sock.sendMessage).toHaveBeenCalledWith('c', { text: 'ABCD1234' });
});

test('falls back to plain text when buttons cannot be sent', async () => {
    service.describe.mockResolvedValue(null);
    sock.sendMessage.mockRejectedValue(new Error('no buttons'));
    await run();
    expect(m.reply).toHaveBeenCalledWith(expect.stringContaining('JADIBOT'));
});

test('opening the name menu does not reset the name', async () => {
    service.describe.mockResolvedValue({ tier: 'premium' });
    await run('nama');
    expect(service.setName).not.toHaveBeenCalled();
    await run('nama reset');
    expect(service.setName).toHaveBeenLastCalledWith('628000000004', '');
    await run('reply');
    expect(ids()).toEqual(['.jadibot reply del harga']);
});

test('only the owner can mark an order paid', async () => {
    await run('lunas JB-1');
    expect(service.confirmOrder).not.toHaveBeenCalled();
    m.isOwner = true;
    await run('lunas jb-1');
    expect(service.confirmOrder).toHaveBeenCalledWith('JB-1');
});
