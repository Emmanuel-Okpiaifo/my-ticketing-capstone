import assert from 'node:assert/strict';
import test from 'node:test';
import { createFakeClock, DAY } from '../src/lib/clock.js';
import { addUser, bearer } from './helpers/auth.js';
import { startApp } from './helpers/http.js';

async function prepareApp(t, start = '2027-01-01T00:00:00.000Z') {
  const clock = createFakeClock(start);
  const app = await startApp(t, { clock });
  const users = {
    owner: bearer('audit-owner', 'organizer'),
    otherOrganizer: bearer('audit-other-organizer', 'organizer'),
    attendee: bearer('audit-attendee', 'attendee'),
  };
  await addUser(app.repository, 'audit-owner', 'organizer');
  await addUser(app.repository, 'audit-other-organizer', 'organizer');
  await addUser(app.repository, 'audit-attendee', 'attendee');
  return { app, clock, users };
}

async function createEvent(app, organizer, startsAt, { title = 'Audit event', capacity = 1 } = {}) {
  const created = await app.call('POST', '/api/events', {
    token: organizer,
    body: {
      title,
      city: 'Lagos',
      venue: 'Gather Hall',
      description: 'A practical event description.',
      startsAt,
    },
  });
  assert.equal(created.statusCode, 201, JSON.stringify(created.body));
  const tier = await app.call('POST', `/api/events/${created.body.id}/tiers`, {
    token: organizer,
    body: { name: 'General', priceCents: 5000, capacity },
  });
  assert.equal(tier.statusCode, 201, JSON.stringify(tier.body));
  const published = await app.call('POST', `/api/events/${created.body.id}/publish`, {
    token: organizer,
  });
  assert.equal(published.statusCode, 200, JSON.stringify(published.body));
  return { event: created.body, tier: tier.body };
}

test('PATCH event editing enforces owner, role, authentication, existence, and validation rules', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const created = await app.call('POST', '/api/events', {
    token: users.owner,
    body: {
      title: 'Original title',
      city: 'Lagos',
      venue: 'Original venue',
      description: 'Original details.',
      startsAt: new Date(clock().getTime() + 10 * DAY).toISOString(),
    },
  });
  assert.equal(created.statusCode, 201);
  const tier = await app.call('POST', `/api/events/${created.body.id}/tiers`, {
    token: users.owner,
    body: { name: 'General', priceCents: 5000, capacity: 2 },
  });
  assert.equal(tier.statusCode, 201);
  assert.equal(await app.repository.reserveSeats(created.body.id, tier.body.id, 1), true);
  const path = `/api/events/${created.body.id}`;

  const edited = await app.call('PATCH', path, {
    token: users.owner,
    body: { title: 'Updated title', description: 'Updated details.' },
  });
  assert.equal(edited.statusCode, 200);
  assert.equal(edited.body.title, 'Updated title');
  assert.equal(edited.body.description, 'Updated details.');
  assert.equal(edited.body.city, 'Lagos');

  const anotherOrganizer = await app.call('PATCH', path, {
    token: users.otherOrganizer,
    body: { title: 'Not yours' },
  });
  assert.equal(anotherOrganizer.statusCode, 403);
  assert.equal(anotherOrganizer.body.error.code, 'FORBIDDEN');

  const attendee = await app.call('PATCH', path, {
    token: users.attendee,
    body: { title: 'Wrong role' },
  });
  assert.equal(attendee.statusCode, 403);

  const anonymous = await app.call('PATCH', path, { body: { title: 'No token' } });
  assert.equal(anonymous.statusCode, 401);

  const unknown = await app.call('PATCH', '/api/events/missing-event', {
    token: users.owner,
    body: { title: 'Unknown event' },
  });
  assert.equal(unknown.statusCode, 404);

  const invalid = await app.call('PATCH', path, {
    token: users.owner,
    body: { title: 'x'.repeat(121) },
  });
  assert.equal(invalid.statusCode, 400);
  assert.equal(invalid.body.error.code, 'VALIDATION');
  const unchanged = await app.call('GET', path, { token: users.owner });
  assert.equal(unchanged.body.title, 'Updated title');
  assert.equal(unchanged.body.tiers[0].sold, 1);
});

test('event creation and updates reject startsAt values before the service clock', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const past = await app.call('POST', '/api/events', {
    token: users.owner,
    body: {
      title: 'Past event',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: new Date(clock().getTime() - 1).toISOString(),
    },
  });
  assert.equal(past.statusCode, 400);
  assert.equal(past.body.error.code, 'VALIDATION');

  const created = await app.call('POST', '/api/events', {
    token: users.owner,
    body: {
      title: 'Future event',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: new Date(clock().getTime() + DAY).toISOString(),
    },
  });
  const rejected = await app.call('PATCH', `/api/events/${created.body.id}`, {
    token: users.owner,
    body: { startsAt: new Date(clock().getTime() - 1).toISOString() },
  });
  assert.equal(rejected.statusCode, 400);
  assert.equal(rejected.body.error.code, 'VALIDATION');
  const unchanged = await app.call('GET', `/api/events/${created.body.id}`, {
    token: users.owner,
  });
  assert.equal(unchanged.body.startsAt, created.body.startsAt);
});

test('public event listing excludes events that have started', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const { event } = await createEvent(app, users.owner, '2027-01-02T12:00:00.000Z');
  clock.set('2027-01-02T12:00:00.001Z');

  const response = await app.call('GET', '/api/events');
  assert.equal(response.statusCode, 200);
  assert.equal(response.body.events.some((candidate) => candidate.id === event.id), false);
});

test('booking creation and payment reject events that have started', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const { event, tier } = await createEvent(app, users.owner, '2027-01-02T12:00:00.000Z');
  clock.set('2027-01-02T12:00:00.001Z');

  const refused = await app.call('POST', '/api/bookings', {
    token: users.attendee,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(refused.statusCode, 409);
  assert.equal(refused.body.error.code, 'EVENT_STARTED');

  clock.set('2027-01-01T00:00:00.000Z');
  const pending = await app.call('POST', '/api/bookings', {
    token: users.attendee,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(pending.statusCode, 201);
  clock.set('2027-01-02T12:00:00.001Z');
  const payment = await app.call('POST', `/api/bookings/${pending.body.reference}/pay`, {
    token: users.attendee,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(payment.statusCode, 409);
  assert.equal(payment.body.error.code, 'EVENT_STARTED');
  const unchanged = await app.call('GET', `/api/bookings/${pending.body.reference}`, {
    token: users.attendee,
  });
  assert.equal(unchanged.body.status, 'pending');
});

test('waitlist joins and offer acceptance reject events that have started', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const { tier } = await createEvent(app, users.owner, '2027-01-02T00:01:00.000Z');
  const initialBooking = await app.call('POST', '/api/bookings', {
    token: users.attendee,
    body: { tierId: tier.id, quantity: 1 },
  });
  const joined = await app.call('POST', '/api/waitlist', {
    token: users.attendee,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(joined.statusCode, 201);
  await app.call('POST', `/api/bookings/${initialBooking.body.reference}/cancel`, {
    token: users.attendee,
  });

  clock.set('2027-01-02T00:01:00.001Z');
  const joinAfterStart = await app.call('POST', '/api/waitlist', {
    token: users.attendee,
    body: { tierId: tier.id, quantity: 1 },
  });
  assert.equal(joinAfterStart.statusCode, 409);
  assert.equal(joinAfterStart.body.error.code, 'EVENT_STARTED');

  const acceptAfterStart = await app.call('POST', `/api/waitlist/${joined.body.id}/accept`, {
    token: users.attendee,
  });
  assert.equal(acceptAfterStart.statusCode, 409);
  assert.equal(acceptAfterStart.body.error.code, 'EVENT_STARTED');
  const entries = await app.call('GET', '/api/waitlist', { token: users.attendee });
  assert.equal(entries.body.entries[0].status, 'offered');
});

test('event, tier, and account names enforce their configured length limits', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const startsAt = new Date(clock().getTime() + 10 * DAY).toISOString();
  for (const [field, value] of [
    ['title', 'x'.repeat(121)],
    ['city', 'x'.repeat(81)],
    ['venue', 'x'.repeat(81)],
    ['description', 'x'.repeat(2001)],
  ]) {
    const response = await app.call('POST', '/api/events', {
      token: users.owner,
      body: {
        title: 'Valid title',
        city: 'Lagos',
        venue: 'Gather Hall',
        description: 'Valid details.',
        startsAt,
        [field]: value,
      },
    });
    assert.equal(response.statusCode, 400, field);
    assert.equal(response.body.error.code, 'VALIDATION', field);
  }

  const created = await app.call('POST', '/api/events', {
    token: users.owner,
    body: {
      title: 'Valid title',
      city: 'Lagos',
      venue: 'Gather Hall',
      startsAt,
    },
  });
  for (const tier of [
    { name: 'x'.repeat(61), priceCents: 100, capacity: 1 },
    { name: 'General', priceCents: 100, capacity: 100001 },
  ]) {
    const response = await app.call('POST', `/api/events/${created.body.id}/tiers`, {
      token: users.owner,
      body: tier,
    });
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.error.code, 'VALIDATION');
  }

  const nameTooLong = await app.call('POST', '/api/auth/signup', {
    body: {
      name: 'x'.repeat(81),
      email: 'too-long@example.test',
      password: 'valid-password',
    },
  });
  assert.equal(nameTooLong.statusCode, 400);
  assert.equal(nameTooLong.body.error.code, 'VALIDATION');
});

test('the maximum allowed event and tier lengths remain valid', async (t) => {
  const { app, clock, users } = await prepareApp(t);
  const created = await app.call('POST', '/api/events', {
    token: users.owner,
    body: {
      title: 't'.repeat(120),
      city: 'c'.repeat(80),
      venue: 'v'.repeat(80),
      description: 'd'.repeat(2000),
      startsAt: new Date(clock().getTime() + 10 * DAY).toISOString(),
    },
  });
  assert.equal(created.statusCode, 201);
  const tier = await app.call('POST', `/api/events/${created.body.id}/tiers`, {
    token: users.owner,
    body: { name: 'n'.repeat(60), priceCents: 100, capacity: 100000 },
  });
  assert.equal(tier.statusCode, 201);
});
