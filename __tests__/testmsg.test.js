import { jest } from '@jest/globals';
import { decryptAddonPayload, identifyEncryptedAddon } from 'zapo-js/message';
import { proto } from 'zapo-js/proto';
import testMsg from '../src/commands/owner/testmsg.js';

const setup = () => ({
    sock: {
        transport: 'zapo',
        user: { id: '628123:7@s.whatsapp.net', lid: '999:7@lid' },
        relayMessage: jest.fn(async (jid) => ({
            key: { remoteJid: jid, fromMe: true, id: 'POLL1' },
        })),
    },
    m: { chat: '120363000000000000@g.us', isGroup: true, reply: jest.fn() },
});

// Goes through the real proto so a misspelled field fails here, not on the phone.
const wire = (call) => proto.Message.decode(proto.Message.encode(call[1]).finish());

describe('test command', () => {
    test('is owner-only and shows usage for unknown modes', async () => {
        const { sock, m } = setup();
        expect(testMsg).toMatchObject({ name: 'test', category: 'Owner' });
        await testMsg.execute(sock, m, []);
        await testMsg.execute(sock, m, ['constructor']);
        expect(m.reply).toHaveBeenCalledTimes(2);
        expect(sock.relayMessage).not.toHaveBeenCalled();
    });

    test('addopt sends a V6 poll, then an option encrypted with its secret', async () => {
        const { sock, m } = setup();
        await testMsg.execute(sock, m, ['addopt', 'Opsi', 'Z']);
        const [poll, add] = sock.relayMessage.mock.calls.map(wire);
        expect(poll.pollCreationMessageV6.allowAddOption).toBe(true);

        const addon = identifyEncryptedAddon(add);
        expect(addon.kind).toBe('poll_add_option');
        expect(addon.targetMessageKey).toMatchObject({ id: 'POLL1', participant: '999@lid' });
        const plain = await decryptAddonPayload({
            messageSecret: poll.messageContextInfo.messageSecret,
            stanzaId: 'POLL1',
            parentMsgOriginalSender: '999@lid',
            modificationSender: '999@lid',
            modificationType: addon.modificationType,
            ciphertext: addon.encPayload,
            iv: addon.encIv,
        });
        expect(proto.Message.decode(plain).pollAddOptionMessage.addOption.optionName).toBe(
            'Opsi Z'
        );
    });
});
