import { proto } from 'zapo-js/proto';
import command from '../src/commands/owner/testmsg.js';

test.each(['table', 'card', 'chart', 'code'])('relay .test %s through Zapo', async (mode) => {
    let rich, id, presence;
    const sock = {
        transport: 'zapo',
        async relayMessage(jid, body, options) {
            expect(jid).toBe('room@g.us');
            id = options.messageId;
            const decoded = proto.Message.decode(proto.Message.encode(body).finish());
            expect(decoded.messageContextInfo.botMetadata.botResponseId).toBe(id);
            rich = decoded.botForwardedMessage.message.richResponseMessage;
        },
        async sendPresenceUpdate(state) {
            presence = state;
        },
    };
    await command.execute(sock, { chat: 'room@g.us' }, [mode]);
    expect(presence).toBe('paused');
    if (mode === 'code') {
        expect(rich.unifiedResponse).toBeFalsy();
        const part = rich.submessages[1];
        expect(part.codeMetadata.codeBlocks.map((b) => b.codeContent).join('')).toBe(
            'console.log("Halo Zapo!");'
        );
        return;
    }
    const data = JSON.parse(Buffer.from(rich.unifiedResponse.data).toString());
    expect(data.response_id).toBe(id);
    const primitive = data.sections[0].view_model.primitive;
    if (mode === 'table') expect(primitive.__typename).toBe('GenATableUXPrimitive');
    else {
        expect(primitive.__typename).toBe('GenAIaeacdsnwHtmlPrimitive');
        expect(primitive.payload).toContain(mode === 'card' ? '<details>' : 'width:86%');
    }
});

test('map sends a static location without the rich wrapper', async () => {
    let decoded;
    const sock = {
        transport: 'zapo',
        async relayMessage(jid, body) {
            expect(jid).toBe('room@g.us');
            decoded = proto.Message.decode(proto.Message.encode(body).finish());
        },
        async sendPresenceUpdate() {},
    };
    await command.execute(sock, { chat: 'room@g.us' }, ['map']);
    expect(decoded.botForwardedMessage).toBeFalsy();
    expect(decoded.locationMessage).toMatchObject({
        degreesLatitude: -6.1754,
        degreesLongitude: 106.8272,
        isLive: false,
    });
});

test.each([['mix', [4, 5, 2], 'tableMetadata.rows.1.items.0', 'Kopi']])(
    'native rich demo %s',
    async (mode, types, path, value) => {
        let rich;
        const sock = {
            transport: 'zapo',
            async relayMessage(jid, body) {
                const decoded = proto.Message.decode(proto.Message.encode(body).finish());
                rich = decoded.botForwardedMessage.message.richResponseMessage;
            },
            async sendPresenceUpdate() {},
        };
        await command.execute(sock, { chat: 'room@g.us' }, [mode]);
        expect(rich.unifiedResponse).toBeFalsy();
        const parts = rich.submessages.slice(1);
        expect(parts.map((part) => part.messageType)).toEqual(types);
        expect(parts[0]).toHaveProperty(path, value);
    }
);

test.each(['color', 'citation', 'multi'])('rich payload %s', async (mode) => {
    let rich;
    const sock = {
        transport: 'zapo',
        async relayMessage(jid, body) {
            const decoded = proto.Message.decode(proto.Message.encode(body).finish());
            rich = decoded.botForwardedMessage.message.richResponseMessage;
        },
        async sendPresenceUpdate() {},
    };
    await command.execute(sock, { chat: 'room@g.us' }, [mode]);
    if (mode === 'citation' || mode === 'multi') {
        const sections = JSON.parse(Buffer.from(rich.unifiedResponse.data).toString()).sections;
        const parts = sections.map((s) => s.view_model.primitive);
        if (mode === 'citation') expect(parts[0].inline_entities).toHaveLength(2);
        else
            expect(parts.map((p) => p.__typename)).toEqual([
                'GenAIMarkdownTextUXPrimitive',
                'GenATableUXPrimitive',
                'GenAIMarkdownTextUXPrimitive',
            ]);
        return;
    }
    const part = rich.submessages[1];
    if (mode === 'color')
        expect(part.codeMetadata.codeBlocks.map((b) => b.highlightType)).toEqual([
            0, 1, 2, 3, 4, 5,
        ]);
});

test.each(['rainbow', 'terminal', 'profile', 'receipt', 'dashboard'])(
    'styled command %s',
    async (mode) => {
        const messages = [];
        const ids = new Set();
        const sock = {
            transport: 'zapo',
            async relayMessage(jid, body, { messageId }) {
                ids.add(messageId);
                const decoded = proto.Message.decode(proto.Message.encode(body).finish());
                messages.push(decoded.botForwardedMessage.message.richResponseMessage);
            },
            async sendPresenceUpdate() {},
        };
        await command.execute(sock, { chat: 'room@g.us' }, [mode, 'A👩‍💻B', 'CD']);
        expect(messages).toHaveLength(mode === 'dashboard' ? 2 : 1);
        expect(ids.size).toBe(messages.length);
        const parts = messages.at(-1).submessages;
        const blocks = parts.at(-1).codeMetadata.codeBlocks;
        const text = blocks.map((b) => b.codeContent).join('');
        expect(new Set(blocks.map((b) => b.highlightType)).size).toBeGreaterThan(2);
        if (mode === 'rainbow') {
            expect(text).toBe('A👩‍💻B CD');
            expect(blocks.map((b) => b.highlightType)).toEqual([1, 2, 3, 4, 5, 1]);
        }
        if (mode === 'terminal') expect(text).toContain('Session ready');
        if (mode === 'profile') expect(text).toContain('840/1050');
        if (mode === 'receipt') {
            expect(parts[1].tableMetadata.rows).toHaveLength(3);
            expect(text).toContain('Rp12.000');
        }
        if (mode === 'dashboard') {
            const data = JSON.parse(Buffer.from(messages[0].unifiedResponse.data).toString());
            const p = data.sections.map((s) => s.view_model.primitive);
            expect(p[0].text).toContain('Dashboard');
            expect(p[1].__typename).toBe('GenATableUXPrimitive');
            expect(p[2].inline_entities).toHaveLength(2);
            expect(text).toContain('80%');
        }
    }
);

test('retired modes show current help without sending an experimental payload', async () => {
    const retired = [
        'spoiler',
        'spoiler2',
        'question',
        'question2',
        'task',
        'event',
        'reveal',
        'maprich',
        'inline',
        'dynamic',
        'grid',
        'latex',
        'carousel',
        'gif',
    ];
    const replies = [];
    const m = { reply: (text) => replies.push(text) };
    for (const mode of retired) await command.execute({ transport: 'zapo' }, m, [mode]);
    expect(replies).toHaveLength(retired.length);
    const names = replies[0]
        .split('\n')
        .slice(1)
        .map((line) => line.split(' ')[1]);
    for (const mode of retired) expect(names).not.toContain(mode);
    expect(names).toEqual(
        expect.arrayContaining(['rich', 'createevent', 'poll', 'addopt', 'map', 'mix', 'color'])
    );
});
