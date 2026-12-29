import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { jest } from '@jest/globals';
import playcall from '../src/commands/downloader/playcall.js';
import { createCallPlayback } from '../src/wa/callPlayback.js';

const buffer = Buffer.from('test audio');
const load = async () => ({ buffer, title: 'Test' });
const ownerJids = ['100@lid', '628123@s.whatsapp.net'];
const incoming = {
    callId: 'call-1',
    canAccept: true,
    isGroupCall: false,
    mediaType: 'audio',
    peerJid: '100:2@lid',
};

const setup = () => {
    const zapo = new EventEmitter();
    zapo.voip = {
        acceptCall: jest.fn(async () => {}),
        loadAudio: jest.fn(async (callId, file) => {
            zapo.emit('loaded', callId, await readFile(file));
        }),
        endCall: jest.fn(async (callId) => {
            zapo.emit('voip_call_ended', { callId });
        }),
        leaveCall: jest.fn(async (callId) => {
            zapo.emit('voip_call_ended', { callId });
        }),
    };
    return { zapo, playback: createCallPlayback(zapo) };
};

test('plays the requested audio once for the matching caller and hangs up after playback', async () => {
    const { zapo, playback } = setup();
    await expect(playback.prepare(ownerJids, load)).resolves.toBe('Test');

    zapo.emit('voip_call_incoming', { ...incoming, peerJid: '200@lid' });
    zapo.emit('voip_call_incoming', { ...incoming, isGroupCall: true });
    zapo.emit('voip_call_incoming', { ...incoming, mediaType: 'video' });
    expect(zapo.voip.acceptCall).not.toHaveBeenCalled();

    const loaded = once(zapo, 'loaded');
    zapo.emit('voip_call_incoming', incoming);
    zapo.emit('voip_call_incoming', incoming);
    await expect(loaded).resolves.toEqual([incoming.callId, buffer]);
    expect(zapo.voip.acceptCall).toHaveBeenCalledTimes(1);

    zapo.emit('voip_call_outbound_audio_finished', incoming);
    expect(zapo.voip.endCall).toHaveBeenCalledWith(incoming.callId);
    zapo.emit('voip_call_incoming', incoming);
    expect(zapo.voip.acceptCall).toHaveBeenCalledTimes(1);
});

test('releases the playback slot when the caller hangs up before audio is loaded', async () => {
    const { zapo, playback } = setup();
    await playback.prepare(ownerJids, load);
    const call = { ...incoming, peerJid: '300@lid', callerPn: '628123' };
    zapo.emit('voip_call_incoming', call);
    expect(zapo.voip.acceptCall).toHaveBeenCalledWith(call.callId);
    zapo.emit('voip_call_ended', call);
    await expect(playback.prepare(ownerJids, load)).resolves.toBe('Test');
    expect(zapo.voip.loadAudio).not.toHaveBeenCalled();
});

test('discards pending audio after the WhatsApp connection closes', async () => {
    const { zapo, playback } = setup();
    await playback.prepare(ownerJids, load);
    zapo.emit('connection', { status: 'close' });
    zapo.emit('voip_call_incoming', incoming);
    expect(zapo.voip.acceptCall).not.toHaveBeenCalled();
});

test('only accepts the invited audio call of the scheduled group and leaves when audio finishes', async () => {
    const { zapo, playback } = setup();
    const groupJid = '1234@g.us';
    const groupCall = { ...incoming, peerJid: '300@lid', isGroupCall: true, groupJid };
    await expect(playback.prepare([], load, { groupJid })).resolves.toBe('Test');

    zapo.emit('voip_call_incoming', incoming);
    zapo.emit('voip_call_incoming', { ...groupCall, groupJid: '9999@g.us' });
    zapo.emit('voip_call_incoming', { ...groupCall, groupJid: undefined });
    zapo.emit('voip_call_incoming', { ...groupCall, mediaType: 'video' });
    expect(zapo.voip.acceptCall).not.toHaveBeenCalled();

    const loaded = once(zapo, 'loaded');
    zapo.emit('voip_call_incoming', groupCall);
    await expect(loaded).resolves.toEqual([groupCall.callId, buffer]);
    expect(zapo.voip.acceptCall).toHaveBeenCalledTimes(1);
    zapo.emit('voip_call_outbound_audio_finished', groupCall);
    expect(zapo.voip.leaveCall).toHaveBeenCalledWith(groupCall.callId);
    expect(zapo.voip.endCall).not.toHaveBeenCalled();
});

test('keeps group playback owner-only even when invoked through another command', async () => {
    const prepare = jest.fn(async () => 'Test');
    const sock = { callPlayback: { prepare } };
    const message = { chat: '1234@g.us', isGroup: true, reply: jest.fn(async () => {}) };

    await playcall.execute(sock, { ...message, isOwner: false }, [], 'test');
    expect(prepare).not.toHaveBeenCalled();
    await playcall.execute(sock, { ...message, isOwner: true }, [], 'test');
    expect(prepare).toHaveBeenCalledWith([], expect.any(Function), { groupJid: message.chat });
    expect(message.reply).toHaveBeenLastCalledWith(expect.stringContaining('dari grup ini'));
});
