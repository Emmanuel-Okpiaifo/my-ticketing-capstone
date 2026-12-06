import assert from 'node:assert/strict';
import test from 'node:test';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { createSQLiteRepository } from '../src/repositories/sqlite.js';

test('SQLite booking and waitlist transitions compare the current status', async (t) => {
  const database = openDatabase(':memory:');
  t.after(() => closeDatabase(database));
  const repository = createSQLiteRepository(database);

  database.exec(`
    INSERT INTO users (id, name, email, role) VALUES
      ('organizer', 'Organizer', 'organizer@example.test', 'organizer'),
      ('attendee', 'Attendee', 'attendee@example.test', 'attendee');
    INSERT INTO events (id, organizer_id, title, city, venue, starts_at, published)
      VALUES ('event', 'organizer', 'Event', 'Lagos', 'Hall', '2027-03-20T17:00:00Z', 1);
    INSERT INTO ticket_tiers (id, event_id, name, price_cents, capacity, sold)
      VALUES ('tier', 'event', 'General', 1000, 1, 1);
    INSERT INTO bookings (
      id, reference, user_id, event_id, tier_id, quantity, total_cents, status, created_at
    ) VALUES (
      'booking-id', 'BOOKING-REF', 'attendee', 'event', 'tier', 1, 1000, 'paid',
      '2027-01-01T00:00:00.000Z'
    );
    INSERT INTO waitlist_entries (
      id, event_id, tier_id, user_id, quantity, status, created_at
    ) VALUES (
      'waitlist-id', 'event', 'tier', 'attendee', 1, 'offered', '2027-01-01T00:00:00.000Z'
    );
  `);

  const bookingResults = [
    await repository.transitionBooking('BOOKING-REF', 'paid', { status: 'refunded' }),
    await repository.transitionBooking('BOOKING-REF', 'paid', { status: 'cancelled' }),
  ];
  const waitlistResults = [
    await repository.transitionWaitlistEntry('waitlist-id', 'offered', { status: 'expired' }),
    await repository.transitionWaitlistEntry('waitlist-id', 'offered', { status: 'accepted' }),
  ];

  assert.deepEqual(bookingResults, [true, false]);
  assert.deepEqual(waitlistResults, [true, false]);
});
