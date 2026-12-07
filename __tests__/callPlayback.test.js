import { EventEmitter, once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { jest } from '@jest/globals';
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
