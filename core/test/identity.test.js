import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyIdentity, identityCandidates, normalizePhone } from '../src/identity/normalize.js';

test('normalizes Indonesian phone variants', () => {
    assert.equal(normalizePhone('0812-0000-0009'), '6281200000009');
    assert.equal(normalizePhone('81200000009'), '6281200000009');
    assert.equal(normalizePhone('6281200000009'), '6281200000009');
});

test('classifies canonical WhatsApp JID', () => {
    assert.deepEqual(classifyIdentity('6281200000009@s.whatsapp.net'), {
        type: 'whatsapp_jid',
        normalizedValue: '6281200000009@s.whatsapp.net',
    });
});

test('classifies WhatsApp LID without treating it as a phone', () => {
    assert.deepEqual(classifyIdentity('100000000000001@lid'), {
        type: 'whatsapp_lid',
        normalizedValue: '100000000000001@lid',
    });
});

test('phone resolution searches phone and canonical JID', () => {
    assert.deepEqual(identityCandidates('081200000009'), [
        { type: 'phone', normalizedValue: '6281200000009' },
        { type: 'whatsapp_jid', normalizedValue: '6281200000009@s.whatsapp.net' },
    ]);
});

test('rejects malformed phone values', () => {
    assert.throws(() => normalizePhone('123'), /Invalid phone number/);
});
