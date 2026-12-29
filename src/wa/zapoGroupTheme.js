import { randomBytes } from 'node:crypto';
import {
    defineWaClientPlugin,
    isHostedDeviceJid,
    parseSignalAddressFromJid,
    signalAddressKey,
    toUserJid,
    writeRandomPadMax16,
} from 'zapo-js';
import { proto } from 'zapo-js/proto';
import { parseMediaConnResponse } from 'zapo-js/media';
import { ThemeError } from '../lib/group-theme.js';

const groupPattern = /^\d[\d-]*@g\.us$/;
const fail = (code, message) => new ThemeError(code, message);

// Zapo 1.12's regular send path re-encodes Message and drops unknown theme
// fields. This plugin enters below that encoder, using the SAME sender-key
// manager and Signal sessions as regular sends. No second auth/key store.
export const zapoGroupThemePlugin = () =>
    defineWaClientPlugin({
        id: 'kanata.group-theme',
        exposeAs: 'groupTheme',
        setup: ({ client, deps, logger }) => {
            let disposed = false;
            const requireConnection = () => {
                if (disposed || !client.getState().connected) {
                    throw fail(
                        'CONNECTION',
                        'Koneksi WhatsApp belum terbuka. Coba setelah bot tersambung kembali.'
                    );
                }
            };
            return {
                dispose: () => {
                    disposed = true;
                },
                assertConnected: requireConnection,
                refreshMediaConn: async (force = false) => {
                    requireConnection();
                    const options = deps.mediaMessageBuildOptions;
                    const cached = options.getMediaConnCache();
                    if (!force && cached && Date.now() + 60_000 < cached.expiresAtMs) return cached;
                    const response = await options.queryWithContext(
                        'group-theme.media-conn',
                        {
                            tag: 'iq',
                            attrs: { type: 'set', to: 's.whatsapp.net', xmlns: 'w:m' },
                            content: [{ tag: 'media_conn', attrs: {} }],
                        },
                        options.iqTimeoutMs
                    );
                    const media = parseMediaConnResponse(response, Date.now());
                    options.setMediaConnCache(media);
                    return media;
                },
                publish: async (jid, payload, metadata, { ackTimeoutMs = 20_000 } = {}) => {
                    requireConnection();
                    if (
                        !groupPattern.test(jid || '') ||
                        metadata?.id !== jid ||
                        !metadata.participants?.length
                    ) {
                        throw fail('GROUP', 'Metadata atau anggota grup tidak tersedia.');
                    }
                    if (
                        !Buffer.isBuffer(payload) ||
                        !payload.length ||
                        !Number.isInteger(ackTimeoutMs) ||
                        ackTimeoutMs < 1
                    ) {
                        throw fail(
                            'INPUT',
                            'Payload atau batas waktu konfirmasi tema tidak valid.'
                        );
                    }
                    const credentials = client.getCredentials();
                    const mode = metadata.addressingMode || 'lid';
                    if (!['pn', 'lid'].includes(mode))
                        throw fail('ADDRESSING', 'Mode identitas grup tidak dikenali.');
                    const server = mode === 'lid' ? 'lid' : 's.whatsapp.net';
                    const senderJid = mode === 'lid' ? credentials?.meLid : credentials?.meJid;
                    if (!senderJid || parseSignalAddressFromJid(senderJid).server !== server) {
                        throw fail(
                            'ADDRESSING',
                            'Identitas bot belum sesuai dengan mode PN/LID grup. Sambungkan ulang bot sebelum mencoba lagi.'
                        );
                    }
                    const members = metadata.participants.map((p) =>
                        [
                            p.id,
                            p.jid,
                            p.lid && (/^\d+$/.test(p.lid) ? `${p.lid}@lid` : p.lid),
                            p.phoneNumber,
                            p.pn,
                        ].find((id) => typeof id === 'string' && id.endsWith(`@${server}`))
                    );
                    if (members.some((id) => !id))
                        throw fail(
                            'ADDRESSING',
                            'Identitas PN/LID sebagian anggota grup belum tersedia.'
                        );
                    const users = new Set(members.map(toUserJid));
                    const sender = parseSignalAddressFromJid(senderJid);
                    const id = `3EB0${randomBytes(9).toString('hex').toUpperCase()}`;
                    let stage = 'devices';
                    try {
                        const snapshots = await deps.signalDeviceSync.syncDeviceList([...users]);
                        if (
                            !Array.isArray(snapshots) ||
                            ![...users].every((user) =>
                                snapshots.some((s) => s.jid === user && s.deviceJids?.length)
                            )
                        ) {
                            throw fail(
                                'ENCRYPT',
                                'Daftar perangkat sebagian anggota grup belum tersedia. Coba lagi nanti.'
                            );
                        }
                        const devices = [...new Set(snapshots.flatMap((s) => s.deviceJids))].filter(
                            (device) => !isHostedDeviceJid(device) && device !== senderJid
                        );
                        if (!devices.length)
                            throw fail(
                                'GROUP',
                                'Tidak ada perangkat anggota grup yang dapat menerima tema.'
                            );
                        if (
                            devices.some(
                                (device) =>
                                    !users.has(toUserJid(device)) ||
                                    parseSignalAddressFromJid(device).server !== server
                            )
                        ) {
                            throw fail(
                                'ADDRESSING',
                                'Daftar perangkat tidak sesuai identitas PN/LID anggota grup.'
                            );
                        }
                        stage = 'encrypt';
                        // prepareGroupEncryption persists the consumed iteration under
                        // Zapo's sender lock before returning the ciphertext.
                        const encrypted = await deps.senderKeyManager.prepareGroupEncryption(
                            jid,
                            sender,
                            await writeRandomPadMax16(payload)
                        );
                        const addresses = devices.map(parseSignalAddressFromJid);
                        const pending =
                            await deps.senderKeyManager.filterParticipantsNeedingDistribution(
                                jid,
                                encrypted.keyId,
                                addresses
                            );
                        const pendingKeys = new Set(pending.map(signalAddressKey));
                        const recipients = devices.filter((_, index) =>
                            pendingKeys.has(signalAddressKey(addresses[index]))
                        );
                        const content = [
                            {
                                tag: 'enc',
                                attrs: { v: '2', type: 'skmsg', mediatype: 'chat_theme' },
                                content: encrypted.ciphertext.ciphertext,
                            },
                        ];
                        let distributed = [];
                        if (recipients.length) {
                            const sessions =
                                await deps.sessionResolver.ensureSessionsBatch(recipients);
                            if (
                                sessions.length !== recipients.length ||
                                !recipients.every((device) =>
                                    sessions.some((s) => s.jid === device)
                                )
                            ) {
                                throw fail(
                                    'ENCRYPT',
                                    'Kunci enkripsi belum bisa dikirim ke semua perangkat. Coba lagi nanti.'
                                );
                            }
                            const plaintext = await writeRandomPadMax16(
                                proto.Message.encode({
                                    senderKeyDistributionMessage: encrypted.distributionMessage,
                                }).finish()
                            );
                            // Keep the requests in the same order as the prefetched
                            // sessions. SignalProtocol persists the ratchet updates.
                            const results = await deps.signalProtocol.encryptMessagesBatch(
                                sessions.map((s) => ({ address: s.address, plaintext })),
                                sessions
                            );
                            if (
                                results.length !== sessions.length ||
                                results.some(
                                    (r) =>
                                        !r?.ciphertext?.length || !['msg', 'pkmsg'].includes(r.type)
                                )
                            ) {
                                throw fail(
                                    'ENCRYPT',
                                    'Distribusi kunci enkripsi grup tidak lengkap.'
                                );
                            }
                            content.push({
                                tag: 'participants',
                                attrs: {},
                                content: sessions.map((session, index) => ({
                                    tag: 'to',
                                    attrs: { jid: session.jid },
                                    content: [
                                        {
                                            tag: 'enc',
                                            attrs: {
                                                v: '2',
                                                type: results[index].type,
                                                mediatype: 'chat_theme',
                                            },
                                            content: results[index].ciphertext,
                                        },
                                    ],
                                })),
                            });
                            if (results.some((r) => r.type === 'pkmsg')) {
                                if (!credentials.signedIdentity)
                                    throw fail(
                                        'ENCRYPT',
                                        'Identitas perangkat bot belum tersedia.'
                                    );
                                content.push({
                                    tag: 'device-identity',
                                    attrs: {},
                                    content: proto.ADVSignedDeviceIdentity.encode(
                                        credentials.signedIdentity
                                    ).finish(),
                                });
                            }
                            distributed = sessions.map((s) => s.address);
                        }
                        requireConnection();
                        stage = 'ack';
                        // Query registers its waiter before sending, with no implicit
                        // retry. Replaying an uncertain theme update is unsafe.
                        const ack = await client.lowlevel.query(
                            {
                                tag: 'message',
                                attrs: { to: jid, id, type: 'media', addressing_mode: mode },
                                content,
                            },
                            ackTimeoutMs
                        );
                        const childError = Array.isArray(ack.content)
                            ? ack.content.find((child) => child.tag === 'error')
                            : undefined;
                        const errorCode =
                            ack.attrs?.error ??
                            childError?.attrs?.code ??
                            (ack.tag === 'error' ||
                            ack.attrs?.type === 'error' ||
                            ack.attrs?.class === 'error'
                                ? ack.attrs?.code || 'UNKNOWN'
                                : undefined);
                        if (childError || (errorCode != null && String(errorCode) !== '0')) {
                            const code = /^\d{3,5}$/.test(String(errorCode))
                                ? String(errorCode)
                                : 'UNKNOWN';
                            const error = fail(
                                'ACK_REJECTED',
                                `WhatsApp menolak perubahan tema (kode ${code}).${code === '403' ? ' Periksa izin admin bot di grup.' : ''}`
                            );
                            error.serverCode = code;
                            throw error;
                        }
                        if (
                            ack.tag !== 'ack' ||
                            ack.attrs?.class !== 'message' ||
                            ack.attrs.id !== id ||
                            (ack.attrs.from && ack.attrs.from !== jid)
                        ) {
                            throw fail(
                                'ACK_CONNECTION',
                                'Konfirmasi tema WhatsApp tidak sesuai. Hasil perubahan belum diketahui; periksa grup sebelum mengulang.'
                            );
                        }
                        if (distributed.length) {
                            try {
                                await deps.senderKeyManager.markSenderKeyDistributed(
                                    jid,
                                    encrypted.keyId,
                                    distributed
                                );
                            } catch {
                                logger.warn(
                                    'theme accepted; sender-key distribution bookkeeping failed',
                                    { id }
                                );
                            }
                        }
                        logger.info('group theme accepted', {
                            id,
                            addressingMode: mode,
                            devices: devices.length,
                        });
                        return id;
                    } catch (cause) {
                        if (cause instanceof ThemeError) {
                            cause.stage ||= stage;
                            throw cause;
                        }
                        const error =
                            stage === 'ack'
                                ? fail(
                                      /timeout/i.test(cause.message)
                                          ? 'ACK_TIMEOUT'
                                          : 'ACK_CONNECTION',
                                      'Konfirmasi tema WhatsApp belum diterima. Hasil perubahan belum diketahui; periksa grup sebelum mengulang.'
                                  )
                                : fail(
                                      'ENCRYPT',
                                      'Persiapan enkripsi tema grup gagal. Coba lagi setelah koneksi dan data anggota grup tersedia.'
                                  );
                        error.stage = stage;
                        error.cause = cause;
                        throw error;
                    }
                },
            };
        },
        dispose: (transport) => transport.dispose(),
    });
