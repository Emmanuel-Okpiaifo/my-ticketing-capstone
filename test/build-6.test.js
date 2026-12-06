import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { createBooking, getEvent, listEvents, pay } from '../public/js/mockApi.js';
import { formatCountdown, formatDate, formatMoney } from '../public/js/ui.js';

test('formatMoney formats whole cents as Nigerian naira', () => {
  assert.equal(formatMoney(250000), '₦2,500');
  assert.equal(formatMoney(0), '₦0');
  assert.equal(formatMoney(99), '₦0.99');
});

test('formatDate and formatCountdown format valid dates and remaining time', () => {
  assert.match(formatDate('2027-01-16T18:30:00+01:00'), /Jan/);
  assert.equal(formatCountdown('2027-01-01T00:00:10.000Z', Date.parse('2027-01-01T00:00:00.000Z')), '00:10');
  assert.equal(formatCountdown('2027-01-01T00:00:00.000Z', Date.parse('2027-01-01T00:00:01.000Z')), '00:00');
});

test('mock events are published and include a tier with no seats left', async () => {
  const { events } = await listEvents();
  assert.ok(events.length >= 5);
  assert.ok(events.every((event) => event.published));
  assert.ok(events.some((event) => event.tiers.some((tier) => tier.remaining === 0)));
  assert.ok(events.every((event) => new Date(event.startsAt).getFullYear() === 2027));
});

test('listEvents filters case-insensitively and getEvent reports NOT_FOUND', async () => {
  const { events } = await listEvents({ q: 'AFTERGLOW', city: 'lagos' });
  assert.equal(events.length, 1);
  assert.equal(events[0].title, 'Afterglow: A Lagos Rooftop Session');
  await assert.rejects(getEvent('missing-event'), (error) =>
    error.code === 'NOT_FOUND' && error.status === 404
  );
});

test('createBooking rejects invalid quantities and quantities above remaining seats', async () => {
  const { events } = await listEvents();
  const singleSeatTier = events.flatMap((event) => event.tiers)
    .find((tier) => tier.remaining === 1);
  const soldOutTier = events.flatMap((event) => event.tiers)
    .find((tier) => tier.remaining === 0);

  await assert.rejects(createBooking({ tierId: singleSeatTier.id, quantity: 11 }), (error) =>
    error.code === 'VALIDATION' && error.status === 400
  );
  await assert.rejects(createBooking({ tierId: singleSeatTier.id, quantity: 0 }), (error) =>
    error.code === 'VALIDATION' && error.status === 400
  );
  await assert.rejects(createBooking({ tierId: singleSeatTier.id, quantity: 2 }), (error) =>
    error.code === 'SOLD_OUT' && error.status === 409
  );
  await assert.rejects(createBooking({ tierId: soldOutTier.id, quantity: 1 }), (error) =>
    error.code === 'SOLD_OUT' && error.status === 409
  );
});

test('declined payment leaves a created booking pending', async () => {
  const { events } = await listEvents();
  const tier = events.flatMap((event) => event.tiers)
    .find((item) => item.remaining > 1);
  const booking = await createBooking({ tierId: tier.id, quantity: 1 });

  await assert.rejects(pay(booking.reference, 'tok_declined'), (error) =>
    error.code === 'PAYMENT_DECLINED' && error.status === 402
  );
  const retry = await pay(booking.reference, 'tok_success');
  assert.equal(retry.status, 'paid');
});

test('page scripts never use fetch or innerHTML', async () => {
  const pagesDirectory = path.resolve('public/js/pages');
  const entries = await readdir(pagesDirectory, { withFileTypes: true });
  const pageFiles = entries.filter((entry) => entry.isFile() && entry.name.endsWith('.js'));

  assert.ok(pageFiles.length > 0);
  for (const file of pageFiles) {
    const source = await readFile(path.join(pagesDirectory, file.name), 'utf8');
    assert.doesNotMatch(source, /\bfetch\s*\(/, `${file.name} must not call fetch()`);
    assert.doesNotMatch(source, /\binnerHTML\b/, `${file.name} must not use innerHTML`);
  }
});
