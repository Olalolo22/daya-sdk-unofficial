import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import { DayaWebhookSignatureError, computeSignature, constructEvent, memoryDeduper, verifySignature } from '../src/index.js';

const secret = 'whsec_test_123';
const body = JSON.stringify({
  id: 'evt_1',
  event: 'deposit.completed',
  timestamp: '2026-12-06T18:00:00Z',
  data: { id: 'dep_1', status: 'COMPLETED' },
});
// Independent reference signature, computed exactly like Daya's Node docs example.
const goodSig = createHmac('sha256', secret).update(body, 'utf8').digest('hex');

describe('webhook signatures', () => {
  it('matches the docs recipe: hex HMAC-SHA256 of the raw body', () => {
    assert.equal(computeSignature(body, secret), goodSig);
    assert.equal(computeSignature(Buffer.from(body), secret), goodSig);
  });

  it('accepts a valid signature (any case, header array)', () => {
    assert.equal(verifySignature(body, goodSig, secret), true);
    assert.equal(verifySignature(body, goodSig.toUpperCase(), secret), true);
    assert.equal(verifySignature(body, [goodSig], secret), true);
  });

  it('rejects tampering, wrong secret, junk and missing headers', () => {
    assert.equal(verifySignature(body.replace('COMPLETED', 'FAILED'), goodSig, secret), false);
    assert.equal(verifySignature(body, goodSig, 'other'), false);
    assert.equal(verifySignature(body, 'sha256=' + goodSig, secret), false);
    assert.equal(verifySignature(body, 'abc', secret), false);
    assert.equal(verifySignature(body, undefined, secret), false);
  });

  it('constructEvent returns the parsed event', async () => {
    const evt = await constructEvent<{ status: string }>(body, goodSig, secret);
    assert.equal(evt.event, 'deposit.completed');
    assert.equal(evt.data.status, 'COMPLETED');
  });

  it('constructEvent throws on a bad signature', async () => {
    await assert.rejects(constructEvent(body, '0'.repeat(64), secret), DayaWebhookSignatureError);
  });

  it('blocks replayed deliveries when a deduper is supplied', async () => {
    const isDuplicate = memoryDeduper();
    await constructEvent(body, goodSig, secret, { isDuplicate });
    await assert.rejects(constructEvent(body, goodSig, secret, { isDuplicate }), /Duplicate webhook delivery evt_1/);
  });

  it('optionally rejects old events using the signed timestamp', async () => {
    const now = () => new Date('2026-12-06T18:10:00Z');
    await assert.rejects(constructEvent(body, goodSig, secret, { maxAgeSeconds: 300, now }), /older than 300s/);
    await constructEvent(body, goodSig, secret, { maxAgeSeconds: 900, now });
  });
});
