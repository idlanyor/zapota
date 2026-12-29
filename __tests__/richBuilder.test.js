import { jest } from '@jest/globals';
import { proto } from 'zapo-js/proto';
import { serialize } from '../src/utils/serialize.js';
import { colored, progressBar, rainbow, table } from '../src/wa/richBuilder.js';
import button from '../src/commands/owner/testbutton.js';
import testCommand from '../src/commands/owner/testmsg.js';

const incoming = (sock, message = { conversation: '.test rich' }) =>
    serialize(
        {
            key: { remoteJid: '123@g.us', participant: '62811@s.whatsapp.net', id: 'Q1' },
            message,
        },
        sock
    );
const socket = () => ({
    transport: 'zapo',
    user: { id: '628000@s.whatsapp.net' },
    sendMessage: jest.fn(),
    relayMessage: jest.fn(),
    async sendPresenceUpdate() {},
});
const decode = (body) => proto.Message.decode(proto.Message.encode(body).finish());

test('serialized plugin reply keeps quote and native component order', async () => {
    const sock = socket();
    const m = incoming(sock);
    await m.replyRich({
        title: 'Test',
        content: [
            rainbow('A'),
            colored('OK', 'string'),
            progressBar('HP', 85),
            table(['Item', 'Harga'], [['Potion', 500]]),
        ],
    });
    const rich = decode(sock.relayMessage.mock.calls[0][1]).botForwardedMessage.message
        .richResponseMessage;
    expect(rich.contextInfo.stanzaId).toBe('Q1');
    expect(rich.submessages.map((p) => p.messageType)).toEqual([2, 5, 5, 5, 4]);
    expect(rich.submessages[4].tableMetadata.rows[1].items).toEqual(['Potion', '500']);
});
test('plain fallback uses current reply handler', async () => {
    const sock = socket();
    delete sock.relayMessage;
    const m = incoming(sock);
    m.reply = jest.fn();
    await m.replyRich({ title: 'Test', content: [colored('OK'), table(['HP'], [[10]])] });
    expect(m.reply).toHaveBeenCalledWith('Test\nOK\nHP\n10');
});
test('reject malformed components', () => {
    expect(() => colored('a', 'invalid')).toThrow();
    expect(() => progressBar('HP', NaN)).toThrow();
    expect(() => table(['HP'], [[]])).toThrow();
});
test.each(['rich', 'list'])('button %s round trip', async (mode) => {
    const sock = socket();
    await button.execute(sock, incoming(sock), [mode]);
    const buttons = decode(sock.sendMessage.mock.calls[0][1]).interactiveMessage.nativeFlowMessage
        .buttons;
    const options = buttons.map((b) => JSON.parse(b.buttonParamsJson));
    const rows = mode === 'rich' ? options : options[0].sections[0].rows;
    expect(rows.map((r) => r.id)).toEqual(['.test rich', '.test profile', '.test receipt']);
    const m = incoming(sock, {
        interactiveResponseMessage: {
            nativeFlowResponseMessage: { paramsJson: JSON.stringify({ id: rows[0].id }) },
        },
    });
    expect(m.body).toBe('.test rich');
    await testCommand.execute(sock, m, m.args);
    expect(sock.relayMessage).toHaveBeenCalledTimes(1);
});
