import assert from 'node:assert/strict';
import test from 'node:test';
import { calculateRefund } from '../src/domain/refundPolicy.js';
import { createFakeClock, DAY, HOUR } from '../src/lib/clock.js';

const START = Date.parse('2027-01-20T12:00:00.000Z');

function refundFor(millisecondsBeforeStart, amountCents = 10000) {
  const now = new Date(START - millisecondsBeforeStart);
  return calculateRefund({
    amountCents,
    startsAt: new Date(START).toISOString(),
    now,
  });
}

test('refund policy pays 100% ten days and exactly seven days before the event', () => {
  assert.equal(refundFor(10 * DAY).percent, 100);
  assert.equal(refundFor(7 * DAY).percent, 100);
});

test('refund policy pays 50% six days twenty-three hours and three days before', () => {
  assert.equal(refundFor(6 * DAY + 23 * HOUR).percent, 50);
  assert.equal(refundFor(3 * DAY).percent, 50);
});

test('exactly two days receives 50%, while one day twenty-three hours receives none', () => {
  assert.equal(refundFor(2 * DAY).percent, 50);
  assert.equal(refundFor(DAY + 23 * HOUR).percent, 0);
});

test('refund policy rejects cancellation after the event starts', () => {
  assert.throws(
    () => refundFor(0),
    (error) => error.code === 'EVENT_STARTED',
  );
});

test('refund amounts round down to whole cents', () => {
  assert.deepEqual(refundFor(3 * DAY, 10001), {
    amountCents: 10001,
    percent: 50,
    refundCents: 5000,
  });
});

test('invalid refund inputs use the VALIDATION code', () => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  assert.throws(
    () => calculateRefund({ amountCents: 1.5, startsAt: '2027-02-01', now: clock() }),
    (error) => error.code === 'VALIDATION',
  );
});
