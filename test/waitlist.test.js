import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeClock, DAY, MINUTE } from '../src/lib/clock.js';
import { startApp } from './helpers/http.js';

async function createEventWithTier(app, clock, capacity = 1, title = 'Waitlist event') {
  const organizer = await app.signup('Waitlist Organizer', 'organizer');
  const eventResponse = await app.call('POST', '/api/events', {
    token: organizer.body.token,
    body: {
      title,
      city: 'Lagos',
      venue: 'Test Hall',
      startsAt: new Date(clock().getTime() + 30 * DAY).toISOString(),
    },
  });
  assert.equal(eventResponse.statusCode, 201);
  const event = eventResponse.body;
  const tierResponse = await app.call('POST', `/api/events/${event.id}/tiers`, {
    token: organizer.body.token,
    body: { name: 'General', priceCents: 2500, capacity },
  });
  assert.equal(tierResponse.statusCode, 201);
  await app.call('POST', `/api/events/${event.id}/publish`, {
    token: organizer.body.token,
  });
  return { organizer, event, tier: tierResponse.body };
}

async function fillTier(app, tierId) {
  const attendee = await app.signup('Original attendee');
  const booking = await app.call('POST', '/api/bookings', {
    token: attendee.body.token,
    body: { tierId, quantity: 1 },
  });
  assert.equal(booking.statusCode, 201);
  return { attendee, booking: booking.body };
}

async function createSoldOutScenario(t) {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock });
  const { event, tier } = await createEventWithTier(app, clock);
  const original = await fillTier(app, tier.id);
  return { app, clock, event, tier, original };
}

async function join(app, token, tierId, quantity) {
  return app.call('POST', '/api/waitlist', {
    token,
    body: { tierId, ...(quantity === undefined ? {} : { quantity }) },
  });
}

async function releaseToWaitlist(app, attendee, booking) {
  return app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
}

test('waitlist rejects unknown tiers and unpublished events', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock });
  const organizer = await app.signup('Draft organizer', 'organizer');
  const attendee = await app.signup('Waitlist attendee');
  const event = await app.call('POST', '/api/events', {
    token: organizer.body.token,
    body: {
      title: 'Unpublished event',
      city: 'Lagos',
      venue: 'Test Hall',
      startsAt: new Date(clock().getTime() + 30 * DAY).toISOString(),
    },
  });
  const tier = await app.call('POST', `/api/events/${event.body.id}/tiers`, {
    token: organizer.body.token,
    body: { name: 'General', priceCents: 2500, capacity: 1 },
  });

  const missing = await join(app, attendee.body.token, 'missing-tier');
  assert.equal(missing.statusCode, 404);
  assert.equal(missing.body.error.code, 'NOT_FOUND');
  const unpublished = await join(app, attendee.body.token, tier.body.id);
  assert.equal(unpublished.statusCode, 409);
  assert.equal(unpublished.body.error.code, 'INVALID_STATE');
});

test('waitlist joins are ordered and an available tier returns NOT_SOLD_OUT', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock });
  const { tier } = await createEventWithTier(app, clock, 1);
  const original = await fillTier(app, tier.id);
  const first = await app.signup('First in line');
  const second = await app.signup('Second in line');

  const firstEntry = await join(app, first.body.token, tier.id);
  const secondEntry = await join(app, second.body.token, tier.id);
  assert.equal(firstEntry.statusCode, 201);
  assert.equal(firstEntry.body.position, 1);
  assert.equal(secondEntry.statusCode, 201);
  assert.equal(secondEntry.body.position, 2);

  const mine = await app.call('GET', '/api/waitlist', { token: second.body.token });
  assert.equal(mine.body.entries[0].position, 2);
  assert.equal(mine.body.entries[0].tierName, 'General');
  assert.equal(mine.body.entries[0].event.title, 'Waitlist event');

  const availableEvent = await createEventWithTier(app, clock, 2, 'Seats available');
  const notSoldOut = await join(app, first.body.token, availableEvent.tier.id);
  assert.equal(notSoldOut.statusCode, 409);
  assert.equal(notSoldOut.body.error.code, 'NOT_SOLD_OUT');
  assert.ok(original.booking.reference);
});

test('duplicate and simultaneous joins leave exactly one active entry', async (t) => {
  const { app, tier } = await createSoldOutScenario(t);
  const attendee = await app.signup('One attendee');
  const responses = await Promise.all([
    join(app, attendee.body.token, tier.id),
    join(app, attendee.body.token, tier.id),
  ]);
  assert.equal(responses.filter((response) => response.statusCode === 201).length, 1);
  assert.equal(responses.filter((response) =>
    response.statusCode === 409 &&
    response.body.error.code === 'ALREADY_ON_WAITLIST'
  ).length, 1);

  const repeated = await join(app, attendee.body.token, tier.id);
  assert.equal(repeated.statusCode, 409);
  assert.equal(repeated.body.error.code, 'ALREADY_ON_WAITLIST');
  const mine = await app.call('GET', '/api/waitlist', { token: attendee.body.token });
  assert.equal(mine.body.entries.length, 1);
});

test('twenty joins racing with cancellations never leave waiting entries beside free seats', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock });
  const { event, tier } = await createEventWithTier(app, clock, 1, 'Waitlist race event');
  let buyer = await fillTier(app, tier.id);

  for (let attempt = 0; attempt < 20; attempt += 1) {
    const attendee = await app.signup(`Race attendee ${attempt + 1}`);
    const [joined, cancelled] = await Promise.all([
      join(app, attendee.body.token, tier.id),
      releaseToWaitlist(app, buyer.attendee, buyer.booking),
    ]);
    assert.equal(cancelled.statusCode, 200);

    const [mine, state] = await Promise.all([
      app.call('GET', '/api/waitlist', { token: attendee.body.token }),
      app.call('GET', `/api/events/${event.id}`),
    ]);
    const remaining = state.body.tiers[0].remaining;
    assert.equal(
      mine.body.entries.some((entry) => entry.status === 'waiting') && remaining > 0,
      false,
      `attempt ${attempt + 1} left a waiting entry while ${remaining} seats remained`,
    );

    if (joined.statusCode === 201) {
      const currentEntry = mine.body.entries.find((entry) => entry.tierId === tier.id);
      assert.equal(currentEntry?.status, 'offered');
      const accepted = await app.call(
        'POST',
        `/api/waitlist/${currentEntry.id}/accept`,
        { token: attendee.body.token },
      );
      assert.equal(accepted.statusCode, 201);
      buyer = { attendee, booking: accepted.body };
    } else {
      assert.equal(joined.statusCode, 409);
      assert.equal(joined.body.error.code, 'NOT_SOLD_OUT');
      const replacement = await app.call('POST', '/api/bookings', {
        token: attendee.body.token,
        body: { tierId: tier.id, quantity: 1 },
      });
      assert.equal(replacement.statusCode, 201);
      buyer = { attendee, booking: replacement.body };
    }
  }
});

test('a released seat is held for the first person, who can accept and pay', async (t) => {
  const { app, event, tier, original } = await createSoldOutScenario(t);
  const attendeeA = await app.signup('Waitlist A');
  const attendeeB = await app.signup('Waitlist B');
  const attendeeC = await app.signup('Waitlist C');
  const anotherAttendee = await app.signup('Another attendee');
  const entryA = await join(app, attendeeA.body.token, tier.id);
  await join(app, attendeeB.body.token, tier.id);
  await join(app, attendeeC.body.token, tier.id);

  const cancelled = await releaseToWaitlist(app, original.attendee, original.booking);
  assert.equal(cancelled.statusCode, 200);
  const aList = await app.call('GET', '/api/waitlist', { token: attendeeA.body.token });
  assert.equal(aList.body.entries[0].status, 'offered');
  const bList = await app.call('GET', '/api/waitlist', { token: attendeeB.body.token });
  assert.equal(bList.body.entries[0].position, 1);
  const eventState = await app.call('GET', `/api/events/${event.id}`);
  assert.equal(eventState.body.tiers[0].remaining, 0);

  const soldOutBooking = await app.call('POST', '/api/bookings', {
    token: anotherAttendee.body.token,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(soldOutBooking.statusCode, 409);
  assert.equal(soldOutBooking.body.error.code, 'SOLD_OUT');

  const accepted = await app.call(
    'POST',
    `/api/waitlist/${entryA.body.id}/accept`,
    { token: attendeeA.body.token },
  );
  assert.equal(accepted.statusCode, 201);
  assert.equal(accepted.body.status, 'pending');
  assert.equal(accepted.body.quantity, 1);
  const paid = await app.call('POST', `/api/bookings/${accepted.body.reference}/pay`, {
    token: attendeeA.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(paid.statusCode, 200);
  assert.equal(paid.body.status, 'paid');
});

test('maintenance expires an unaccepted offer and passes the held seat to the next person', async (t) => {
  const { app, clock, tier, original } = await createSoldOutScenario(t);
  const attendeeA = await app.signup('Offer A');
  const attendeeB = await app.signup('Offer B');
  const entryA = await join(app, attendeeA.body.token, tier.id);
  await join(app, attendeeB.body.token, tier.id);
  await releaseToWaitlist(app, original.attendee, original.booking);

  clock.advance(15 * MINUTE);
  const counts = await app.server.runMaintenance();
  assert.equal(counts.expiredOffers, 1);
  const expired = await app.call(
    'POST',
    `/api/waitlist/${entryA.body.id}/accept`,
    { token: attendeeA.body.token },
  );
  assert.equal(expired.statusCode, 410);
  assert.equal(expired.body.error.code, 'OFFER_EXPIRED');
  const next = await app.call('GET', '/api/waitlist', { token: attendeeB.body.token });
  assert.equal(next.body.entries[0].status, 'offered');
});

test('accepting after the deadline expires the offer immediately; other users are forbidden', async (t) => {
  const { app, clock, tier, original } = await createSoldOutScenario(t);
  const attendeeA = await app.signup('Deadline A');
  const attendeeB = await app.signup('Deadline B');
  const other = await app.signup('Not the owner');
  const entryA = await join(app, attendeeA.body.token, tier.id);
  await join(app, attendeeB.body.token, tier.id);
  await releaseToWaitlist(app, original.attendee, original.booking);

  const forbidden = await app.call(
    'POST',
    `/api/waitlist/${entryA.body.id}/accept`,
    { token: other.body.token },
  );
  assert.equal(forbidden.statusCode, 403);
  assert.equal(forbidden.body.error.code, 'FORBIDDEN');

  clock.advance(15 * MINUTE);
  const expired = await app.call(
    'POST',
    `/api/waitlist/${entryA.body.id}/accept`,
    { token: attendeeA.body.token },
  );
  assert.equal(expired.statusCode, 410);
  assert.equal(expired.body.error.code, 'OFFER_EXPIRED');
  const next = await app.call('GET', '/api/waitlist', { token: attendeeB.body.token });
  assert.equal(next.body.entries[0].status, 'offered');
});
