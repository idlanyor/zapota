import { createHash } from 'node:crypto';
import { jest } from '@jest/globals';

const award = jest.fn(async () => null);
const get = jest.fn();
jest.unstable_mockModule('../src/services/rpgService.js', () => ({ awardMinigameWin: award }));
jest.unstable_mockModule('axios', () => ({ default: { get } }));

const { default: game } = await import('../src/commands/games/cerdascermat.js');
const { sessionManager } = await import('../src/utils/session.js');

const CHAT = '120363000000000000@g.us';
const question = (pertanyaan) => ({
    data: {
        status: true,
        data: {
            soal: [
                { pertanyaan, semua_jawaban: [{ a: 'satu' }, { b: 'dua' }], jawaban_benar: 'b' },
            ],
        },
    },
});

const start = async (pertanyaan = '1 + 1 = ....') => {
    get.mockResolvedValue(question(pertanyaan));
    const sock = {
        transport: 'zapo',
        sendMessage: jest.fn(async () => ({ key: { id: 'POLL1' } })),
    };
    const m = { chat: CHAT, reply: jest.fn() };
    await game.execute(sock, m, ['matematika']);
    const send = (msg) =>
        game.handleSession(sock, { chat: CHAT, reply: m.reply, ...msg }, sessionManager.get(CHAT));
    const vote = (sender, option, id = 'POLL1') =>
        send({
            sender,
            mtype: 'pollUpdateMessage',
            body: '',
            message: {
                pollUpdateMessage: {
                    pollCreationMessageKey: { id },
                    vote: {
                        selectedOptions: option
                            ? [createHash('sha256').update(option).digest()]
                            : [],
                    },
                },
            },
        });
    return { sock, m, send, vote, lastText: () => sock.sendMessage.mock.lastCall[1].text };
};

describe('cerdascermat poll', () => {
    beforeEach(() => {
        sessionManager.delete(CHAT);
        award.mockClear();
    });

    test('sends the options as a poll and rewards the correct vote once', async () => {
        const { sock, vote, lastText } = await start();
        expect(sock.sendMessage.mock.calls[0][1].poll).toMatchObject({
            values: ['A. satu', 'B. dua'],
            hideParticipantName: true,
        });

        await vote('1@lid', 'A. satu');
        expect(lastText()).toContain('SALAH');
        await vote('1@lid', 'B. dua');
        expect(sock.sendMessage).toHaveBeenCalledTimes(2); // poll + satu balasan SALAH
        expect(award).not.toHaveBeenCalled();

        await vote('2@lid', 'B. dua');
        expect(lastText()).toContain('BENAR');
        expect(award).toHaveBeenCalledTimes(1);
        expect(award).toHaveBeenCalledWith('2@lid');
        expect(sessionManager.get(CHAT)).toBeFalsy();
    });

    test('ignores withdrawn votes and votes on other polls', async () => {
        const { sock, vote } = await start();
        await vote('1@lid', null);
        await vote('1@lid', 'A. satu', 'OTHER');
        expect(sock.sendMessage).toHaveBeenCalledTimes(1);
        expect(sessionManager.get(CHAT).data.attempts).toEqual({});
    });

    test('still accepts a typed reply', async () => {
        const { m, send } = await start();
        await send({ sender: '1@lid', mtype: 'conversation', body: 'B', quoted: { fromMe: true } });
        expect(m.reply.mock.lastCall[0]).toContain('BENAR');
    });

    test('falls back to text when the question is too long for a poll', async () => {
        const { sock, m } = await start('x'.repeat(300));
        expect(sock.sendMessage).not.toHaveBeenCalled();
        expect(m.reply.mock.lastCall[0]).toContain('A. satu\nB. dua');
    });
});
