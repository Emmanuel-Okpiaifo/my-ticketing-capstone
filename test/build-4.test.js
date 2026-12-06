import assert from 'node:assert/strict';
import test from 'node:test';
import { request as httpRequest } from 'node:http';
import { createHttpServer } from '../src/http/app.js';
import { createMemoryRepository } from '../src/repositories/memory.js';
import { createFakeClock } from '../src/lib/clock.js';
import { addUser, bearer, TEST_AUTH_SECRET } from './helpers/auth.js';

function request(server, { method = 'GET', path = '/', body, headers = {} } = {}) {
  const { port } = server.address();
  return new Promise((resolve, reject) => {
    const req = httpRequest(
      { method, port, host: '127.0.0.1', path, headers },
      (response) => {
        const chunks = [];
        response.on('data', (chunk) => chunks.push(chunk));
        response.on('end', () => resolve({
          statusCode: response.statusCode,
          body: Buffer.concat(chunks).toString('utf8'),
        }));
      },
    );
    req.on('error', reject);
    if (body !== undefined) {
      req.write(body);
    }
    req.end();
  });
}

async function startServer(t, options) {
  const repository = createMemoryRepository();
  for (const [id, role] of [
    ['organizer-1', 'organizer'],
    ['another-organizer', 'organizer'],
    ['attendee-1', 'attendee'],
    ['another-attendee', 'attendee'],
  ]) {
    await addUser(repository, id, role);
  }
  const server = createHttpServer({ ...options, repository, authSecret: TEST_AUTH_SECRET });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  t.after(() => new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  }));
  return server;
}

function parse(response) {
  return JSON.parse(response.body);
}

test('Build 4 API supports event publishing, search, booking, payment retry, and cancellation', async (t) => {
  const charges = [];
  const clock = createFakeClock('2027-12-04T00:00:00.000Z');
  const server = await startServer(t, {
    clock,
    paymentGateway: {
      async charge(payment) {
        charges.push(payment);
        return payment.decline
          ? { success: false }
          : { success: true, transactionId: 'test-transaction' };
      },
    },
  });
  const organizer = { authorization: bearer('organizer-1', 'organizer'), 'content-type': 'application/json' };
  const attendee = { authorization: bearer('attendee-1', 'attendee'), 'content-type': 'application/json' };

  const created = await request(server, {
    method: 'POST',
    path: '/api/events',
    headers: organizer,
    body: JSON.stringify({
      title: 'Lagos Tech Meetup',
      city: 'Lagos',
      venue: 'Landmark Centre',
      description: 'Lightning talks, live demos, and time to connect with local builders.',
      startsAt: '2027-12-05T17:00:00Z',
    }),
  });
  assert.equal(created.statusCode, 201);
  const event = parse(created);
  assert.equal(event.title, 'Lagos Tech Meetup');
  assert.equal(event.startsAt, '2027-12-05T17:00:00Z');
  assert.equal(event.description, 'Lightning talks, live demos, and time to connect with local builders.');

  const tierResponse = await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/tiers`,
    headers: organizer,
    body: JSON.stringify({ name: 'General', priceCents: 500000, capacity: 3 }),
  });
  assert.equal(tierResponse.statusCode, 201);
  const tier = parse(tierResponse);
  assert.equal(tier.sold, 0);
  assert.equal(tier.seatsLeft, 3);

  const unpublishedList = parse(await request(server, { path: '/api/events' }));
  assert.deepEqual(unpublishedList, { events: [] });

  const published = await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/publish`,
    headers: { authorization: bearer('organizer-1', 'organizer') },
  });
  assert.equal(published.statusCode, 200);
  assert.equal(parse(published).status, 'published');

  const search = await request(server, { path: '/api/events?city=lagos&sort=price' });
  assert.equal(search.statusCode, 200);
  assert.deepEqual(parse(search).events.map((item) => item.id), [event.id]);

  const bookingResponse = await request(server, {
    method: 'POST',
    path: '/api/bookings',
    headers: attendee,
    body: JSON.stringify({ tierId: tier.id, quantity: 2 }),
  });
  assert.equal(bookingResponse.statusCode, 201);
  const booking = parse(bookingResponse);
  assert.equal(booking.status, 'pending');
  assert.equal(booking.totalCents, 1000000);

  const declined = await request(server, {
    method: 'POST',
    path: `/api/bookings/${booking.reference}/pay`,
    headers: attendee,
    body: JSON.stringify({ paymentToken: 'tok_declined' }),
  });
  assert.equal(declined.statusCode, 402);
  assert.equal(parse(declined).error.code, 'PAYMENT_DECLINED');
  assert.equal(charges.length, 1);
  assert.equal(Object.hasOwn(charges[0], 'cardNumber'), false);

  const forbiddenPayment = await request(server, {
    method: 'POST',
    path: `/api/bookings/${booking.reference}/pay`,
    headers: { authorization: bearer('another-attendee', 'attendee'), 'content-type': 'application/json' },
    body: JSON.stringify({ paymentToken: 'tok_success' }),
  });
  assert.equal(forbiddenPayment.statusCode, 403);
  assert.equal(parse(forbiddenPayment).error.code, 'FORBIDDEN');
  assert.equal(charges.length, 1);

  const paid = await request(server, {
    method: 'POST',
    path: `/api/bookings/${booking.reference}/pay`,
    headers: attendee,
    body: JSON.stringify({ paymentToken: 'tok_success' }),
  });
  assert.equal(paid.statusCode, 200);
  assert.equal(parse(paid).status, 'paid');
  assert.equal(charges.length, 2);

  const repeatedPayment = await request(server, {
    method: 'POST',
    path: `/api/bookings/${booking.reference}/pay`,
    headers: attendee,
    body: JSON.stringify({ paymentToken: 'tok_success' }),
  });
  assert.equal(repeatedPayment.statusCode, 409);
  assert.equal(parse(repeatedPayment).error.code, 'INVALID_TRANSITION');
  assert.equal(charges.length, 2);

  clock.set('2027-12-05T17:00:00.001Z');
  const paidCancellation = await request(server, {
    method: 'POST',
    path: `/api/bookings/${booking.reference}/cancel`,
    headers: { authorization: bearer('attendee-1', 'attendee') },
  });
  // Cancellation is refused once the test clock reaches the event start.
  assert.equal(paidCancellation.statusCode, 409);
  assert.equal(parse(paidCancellation).error.code, 'EVENT_STARTED');

  clock.set('2027-12-04T00:00:00.000Z');
  const cancelBookingResponse = await request(server, {
    method: 'POST',
    path: '/api/bookings',
    headers: attendee,
    body: JSON.stringify({ tierId: tier.id, quantity: 1 }),
  });
  assert.equal(cancelBookingResponse.statusCode, 201);
  const unpaidBooking = parse(cancelBookingResponse);

  const cancelled = await request(server, {
    method: 'POST',
    path: `/api/bookings/${unpaidBooking.reference}/cancel`,
    headers: { authorization: bearer('attendee-1', 'attendee') },
  });
  assert.equal(cancelled.statusCode, 200);
  assert.equal(parse(cancelled).status, 'cancelled');

  const finalEvents = parse(await request(server, { path: '/api/events?city=LAGOS' }));
  assert.equal(finalEvents.events[0].tiers[0].remaining, 1);
});

test('API returns consistent errors for missing identity, invalid JSON, and invalid input', async (t) => {
  const server = await startServer(t);

  const unauthenticated = await request(server, {
    method: 'POST',
    path: '/api/events',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Meetup',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05',
    }),
  });
  assert.equal(unauthenticated.statusCode, 401);
  assert.deepEqual(parse(unauthenticated).error, {
    code: 'UNAUTHENTICATED',
    message: 'Log in first.',
  });

  const invalidJson = await request(server, {
    method: 'POST',
    path: '/api/events',
    headers: { authorization: bearer('organizer-1', 'organizer'), 'content-type': 'application/json' },
    body: '{',
  });
  assert.equal(invalidJson.statusCode, 400);
  assert.equal(parse(invalidJson).error.code, 'INVALID_JSON');
  assert.equal(Object.hasOwn(parse(invalidJson).error, 'stack'), false);

  const invalidPrice = await request(server, {
    method: 'GET',
    path: '/api/events?maxPriceCents=10.5',
  });
  assert.equal(invalidPrice.statusCode, 400);
  assert.equal(parse(invalidPrice).error.code, 'VALIDATION');
});

test('API refuses publishing an event without a tier and reports unknown routes as JSON 404', async (t) => {
  const server = await startServer(t);
  const created = await request(server, {
    method: 'POST',
    path: '/api/events',
    headers: { authorization: bearer('organizer-1', 'organizer'), 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'No tickets',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05',
    }),
  });
  const event = parse(created);

  const publish = await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/publish`,
    headers: { authorization: bearer('organizer-1', 'organizer') },
  });
  assert.equal(publish.statusCode, 409);
  assert.equal(parse(publish).error.code, 'INVALID_STATE');

  const unknown = await request(server, { path: '/api/unknown' });
  assert.equal(unknown.statusCode, 404);
  assert.equal(parse(unknown).error.code, 'NOT_FOUND');
});

test('concurrent payments charge a booking only once', async (t) => {
  let chargeCount = 0;
  let releaseCharge;
  const chargeStarted = new Promise((resolve) => {
    releaseCharge = resolve;
  });
  let finishCharge;
  const chargeResult = new Promise((resolve) => {
    finishCharge = resolve;
  });
  const server = await startServer(t, {
    paymentGateway: {
      async charge() {
        chargeCount += 1;
        releaseCharge();
        return chargeResult;
      },
    },
  });

  const organizer = { authorization: bearer('organizer-1', 'organizer'), 'content-type': 'application/json' };
  const eventResponse = await request(server, {
    method: 'POST',
    path: '/api/events',
    headers: organizer,
    body: JSON.stringify({
      title: 'Concurrency test',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05',
    }),
  });
  const event = parse(eventResponse);
  const tierResponse = await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/tiers`,
    headers: organizer,
    body: JSON.stringify({ name: 'General', priceCents: 500, capacity: 2 }),
  });
  const tier = parse(tierResponse);
  await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/publish`,
    headers: { authorization: bearer('organizer-1', 'organizer') },
  });
  const bookingResponse = await request(server, {
    method: 'POST',
    path: '/api/bookings',
    headers: { authorization: bearer('attendee-1', 'attendee'), 'content-type': 'application/json' },
    body: JSON.stringify({ tierId: tier.id, quantity: 1 }),
  });
  const booking = parse(bookingResponse);
  const payRequest = () => request(server, {
    method: 'POST',
    path: `/api/bookings/${booking.reference}/pay`,
    headers: { authorization: bearer('attendee-1', 'attendee'), 'content-type': 'application/json' },
    body: JSON.stringify({ paymentToken: 'tok_success' }),
  });

  const firstPayment = payRequest();
  await chargeStarted;
  const secondPayment = payRequest();
  const secondResponse = await secondPayment;
  finishCharge({ success: true, transactionId: 'concurrent-test' });
  const firstResponse = await firstPayment;

  const outcomes = [firstResponse, secondResponse];
  assert.equal(outcomes.filter((response) => response.statusCode === 200).length, 1);
  assert.equal(outcomes.filter((response) => response.statusCode === 409).length, 1);
  assert.equal(
    outcomes.find((response) => response.statusCode === 409) &&
      parse(outcomes.find((response) => response.statusCode === 409)).error.code,
    'INVALID_TRANSITION',
  );
  assert.equal(chargeCount, 1);
});

test('event organizer can unpublish an event but other users cannot', async (t) => {
  const server = await startServer(t);
  const eventResponse = await request(server, {
    method: 'POST',
    path: '/api/events',
    headers: { authorization: bearer('organizer-1', 'organizer'), 'content-type': 'application/json' },
    body: JSON.stringify({
      title: 'Unpublish test',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-12-05',
    }),
  });
  const event = parse(eventResponse);
  await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/tiers`,
    headers: { authorization: bearer('organizer-1', 'organizer'), 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'General', priceCents: 500, capacity: 2 }),
  });
  await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/publish`,
    headers: { authorization: bearer('organizer-1', 'organizer') },
  });

  const forbidden = await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/unpublish`,
    headers: { authorization: bearer('another-organizer', 'organizer') },
  });
  assert.equal(forbidden.statusCode, 403);
  assert.equal(parse(forbidden).error.code, 'FORBIDDEN');
  assert.equal(parse(await request(server, { path: '/api/events' })).events.length, 1);

  const unpublished = await request(server, {
    method: 'POST',
    path: `/api/events/${event.id}/unpublish`,
    headers: { authorization: bearer('organizer-1', 'organizer') },
  });
  assert.equal(unpublished.statusCode, 200);
  assert.equal(parse(unpublished).status, 'draft');
  assert.deepEqual(parse(await request(server, { path: '/api/events' })), { events: [] });
});
