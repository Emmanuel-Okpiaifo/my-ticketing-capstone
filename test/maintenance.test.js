import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createFakeClock, DAY, MINUTE } from '../src/lib/clock.js';
import { startApp } from './helpers/http.js';

function recordingGateway() {
  const charges = [];
  return {
    charges,
    async charge(payment) {
      charges.push(payment);
      return { success: true, transactionId: `transaction-${charges.length}` };
    },
    async refund() {
      return { success: true, refundId: 'refund' };
    },
  };
}

async function createPendingBooking(app, clock) {
  const organizer = await app.signup('Maintenance Organizer', 'organizer');
  const attendee = await app.signup('Maintenance Attendee');
  const event = await app.call('POST', '/api/events', {
    token: organizer.body.token,
    body: {
      title: 'Maintenance event',
      city: 'Lagos',
      venue: 'Test Hall',
      startsAt: new Date(clock().getTime() + 30 * DAY).toISOString(),
    },
  });
  const tier = await app.call('POST', `/api/events/${event.body.id}/tiers`, {
    token: organizer.body.token,
    body: { name: 'General', priceCents: 2000, capacity: 1 },
  });
  await app.call('POST', `/api/events/${event.body.id}/publish`, {
    token: organizer.body.token,
  });
  const booking = await app.call('POST', '/api/bookings', {
    token: attendee.body.token,
    body: { tierId: tier.body.id, quantity: 1 },
  });
  return { attendee, event: event.body, booking: booking.body };
}

test('maintenance expires old pending bookings once and releases their seats', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, event, booking } = await createPendingBooking(app, clock);
  const listed = await app.call('GET', '/api/bookings', { token: attendee.body.token });
  assert.equal(listed.body.bookings[0].holdUntil, booking.holdUntil);
  const preview = await app.call(
    'GET',
    `/api/bookings/${booking.reference}/refund-preview`,
    { token: attendee.body.token },
  );
  assert.equal(preview.body.percent, 0);
  assert.equal(preview.body.refundCents, 0);
  clock.advance(11 * MINUTE);

  const first = await app.server.runMaintenance();
  const second = await app.server.runMaintenance();
  assert.deepEqual(first, { expiredBookings: 1, expiredOffers: 0 });
  assert.deepEqual(second, { expiredBookings: 0, expiredOffers: 0 });
  const stored = await app.call('GET', `/api/bookings/${booking.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(stored.body.status, 'cancelled');
  assert.equal(stored.body.cancelReason, 'expired');
  const eventAfter = await app.call('GET', `/api/events/${event.id}`);
  assert.equal(eventAfter.body.tiers[0].remaining, 1);
});

test('an expired pending hold offers its released seat to the waitlist', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, paymentGateway: recordingGateway() });
  const { event, booking } = await createPendingBooking(app, clock);
  const waitingAttendee = await app.signup('Waiting attendee');
  const entry = await app.call('POST', '/api/waitlist', {
    token: waitingAttendee.body.token,
    body: { tierId: booking.tierId, quantity: 1 },
  });
  assert.equal(entry.statusCode, 201);

  clock.advance(11 * MINUTE);
  const counts = await app.server.runMaintenance();
  assert.equal(counts.expiredBookings, 1);
  const updatedEntry = await app.call('GET', '/api/waitlist', {
    token: waitingAttendee.body.token,
  });
  assert.equal(updatedEntry.body.entries[0].status, 'offered');
  const eventAfter = await app.call('GET', `/api/events/${event.id}`);
  assert.equal(eventAfter.body.tiers[0].remaining, 0);
});

test('paying an expired booking before or after maintenance never charges it', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const first = await createPendingBooking(app, clock);
  clock.advance(11 * MINUTE);
  const firstPay = await app.call('POST', `/api/bookings/${first.booking.reference}/pay`, {
    token: first.attendee.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(firstPay.statusCode, 410);
  assert.equal(firstPay.body.error.code, 'BOOKING_EXPIRED');

  const second = await createPendingBooking(app, clock);
  clock.advance(11 * MINUTE);
  await app.server.runMaintenance();
  const secondPay = await app.call('POST', `/api/bookings/${second.booking.reference}/pay`, {
    token: second.attendee.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(secondPay.statusCode, 410);
  assert.equal(secondPay.body.error.code, 'BOOKING_EXPIRED');
  assert.equal(gateway.charges.length, 0);
});

test('maintenance leaves paid bookings untouched', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const gateway = recordingGateway();
  const app = await startApp(t, { clock, paymentGateway: gateway });
  const { attendee, booking } = await createPendingBooking(app, clock);
  const paid = await app.call('POST', `/api/bookings/${booking.reference}/pay`, {
    token: attendee.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(paid.statusCode, 200);
  clock.advance(11 * MINUTE);

  assert.deepEqual(await app.server.runMaintenance(), {
    expiredBookings: 0,
    expiredOffers: 0,
  });
  const unchanged = await app.call('GET', `/api/bookings/${booking.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(unchanged.body.status, 'paid');
});

test('opening a legacy bookings table adds Build 9 check-in columns', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'ticketing-build9-migration-'));
  const databasePath = path.join(directory, 'legacy.db');
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE bookings (
      id TEXT PRIMARY KEY,
      reference TEXT NOT NULL UNIQUE,
      user_id TEXT NOT NULL,
      event_id TEXT NOT NULL,
      tier_id TEXT NOT NULL,
      quantity INTEGER NOT NULL,
      total_cents INTEGER NOT NULL,
      status TEXT NOT NULL,
      payment_id TEXT
    )
  `);
  legacy.prepare(`
    INSERT INTO bookings (
      id, reference, user_id, event_id, tier_id, quantity, total_cents, status, payment_id
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run('legacy-booking', 'LEGACY-BOOKING', 'legacy-user', 'legacy-event', 'legacy-tier', 1, 2000, 'pending', null);
  legacy.close();

  const database = openDatabase(databasePath);
  try {
    const columns = database.prepare('PRAGMA table_info(bookings)').all();
    for (const name of [
      'created_at',
      'paid_at',
      'cancelled_at',
      'cancel_reason',
      'refund_cents',
      'checked_in_at',
      'checked_in_by',
    ]) {
      assert.ok(columns.some((column) => column.name === name), `Missing ${name}`);
    }
    const migrated = database.prepare(
      'SELECT created_at FROM bookings WHERE reference = ?',
    ).get('LEGACY-BOOKING');
    assert.equal(typeof migrated.created_at, 'string');
    assert.ok(Number.isFinite(Date.parse(migrated.created_at)));
  } finally {
    closeDatabase(database);
  }
});
