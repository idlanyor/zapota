import { richDemoModes, sendRichDemo } from '../../wa/richDemo.js';
import { randomBytes } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import {
    collectUniqueUserJids,
    encryptAddonPayload,
    WA_USE_CASE_SECRET_MODIFICATION_TYPES,
} from 'zapo-js/message';
import { proto } from 'zapo-js/proto';

const { SecretEncType } = proto.Message.SecretEncryptedMessage;

const sendPoll = async (sock, m, name) => {
    const messageSecret = randomBytes(32);
    const { key } = await sock.relayMessage(
        m.chat,
        {
            pollCreationMessageV6: {
                name: name || 'Tes pollCreationMessageV6',
                options: [{ optionName: 'Opsi A' }, { optionName: 'Opsi B' }],
                selectableOptionsCount: 1,
                allowAddOption: true,
                hideParticipantName: true,
            },
            messageContextInfo: { messageSecret },
        },
        { disableEphemeralAutoInject: true }
    );
    return { key, messageSecret };
};

// pollAddOptionMessage travels encrypted with the poll's secret, inside secretEncryptedMessage.
const sendAddOption = async (sock, m, optionName) => {
    const { key, messageSecret } = await sendPoll(sock, m, 'Tes pollAddOptionMessage');
    await delay(2000);

    // shortcut: assumes LID addressing outside @s.whatsapp.net chats, read the group's addressing mode if an old PN group ignores the option.
    const isPn = m.chat.endsWith('@s.whatsapp.net');
    const [me] = collectUniqueUserJids(isPn ? sock.user.id : sock.user.lid, sock.user.id);
    const pollKey = { ...key, ...(m.isGroup && { participant: me }) };
    const iv = randomBytes(12);
    const encPayload = await encryptAddonPayload({
        messageSecret,
        stanzaId: key.id,
        parentMsgOriginalSender: me,
        modificationSender: me,
        modificationType: WA_USE_CASE_SECRET_MODIFICATION_TYPES.POLL_ADD_OPTION,
        iv,
        payload: proto.Message.encode({
            pollAddOptionMessage: {
                pollCreationMessageKey: pollKey,
                addOption: { optionName: optionName || 'Opsi C (tambahan)' },
            },
        }).finish(),
    });
    await sock.relayMessage(
        m.chat,
        {
            secretEncryptedMessage: {
                targetMessageKey: pollKey,
                encPayload,
                encIv: iv,
                secretEncType: SecretEncType.POLL_ADD_OPTION,
            },
        },
        { disableEphemeralAutoInject: true }
    );
};

const createTestEvent = (sock, m, title) => {
    if (!title)
        return m.reply('Untuk membuat acara nyata di chat ini, ketik .test createevent [judul]');
    const startTime = Math.floor(Date.now() / 1000) + 3600;
    return sock.sendMessage(m.chat, {
        type: 'event',
        name: title,
        startTime,
        endTime: startTime + 1800,
    });
};

const TESTS = {
    ...Object.fromEntries(
        richDemoModes.map((mode) => [mode, (sock, m, text) => sendRichDemo(sock, m, mode, text)])
    ),
    createevent: createTestEvent,
    poll: sendPoll,
    addopt: sendAddOption,
};

export default {
    name: 'test',
    description: 'Tes jenis pesan WhatsApp baru (khusus owner)',
    category: 'Owner',
    execute: async (sock, m, args) => {
        const mode = args[0]?.toLowerCase();
        if (!Object.hasOwn(TESTS, mode ?? '')) {
            return m.reply(
                'Pakai:\n.test poll [pertanyaan]\n.test addopt [opsi baru]\n.test createevent [judul] (buat acara nyata)' +
                    richDemoModes
                        .map((name) => '\n.test ' + name + (name === 'rainbow' ? ' [teks]' : ''))
                        .join('')
            );
        }
        if (sock.transport !== 'zapo') return m.reply('Tes ini hanya jalan di transport zapo.');
        try {
            await TESTS[mode](sock, m, args.slice(1).join(' '));
        } finally {
            await sock.sendPresenceUpdate?.('paused', m.chat)?.catch(() => {});
        }
    },
};
