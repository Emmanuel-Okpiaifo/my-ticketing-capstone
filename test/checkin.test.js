import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { createFakeClock, DAY } from '../src/lib/clock.js';
import { signTicket, verifyTicket } from '../src/lib/ticketToken.js';
import { createApp } from '../src/http/app.js';
import { startApp } from './helpers/http.js';

const TEST_TICKET_SECRET = 'build-nine-ticket-secret-for-tests';
const TEST_DIRECTORY = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

async function createPaidTicket(app, clock, startsInDays = 10) {
  const organizer = await app.signup('Check-in Organizer', 'organizer');
  const attendee = await app.signup('Check-in Attendee', 'attendee');
  const staff = await app.signup('Check-in Staff', 'staff');
  const secondStaff = await app.signup('Second Check-in Staff', 'staff');

  const eventResponse = await app.call('POST', '/api/events', {
    token: organizer.body.token,
    body: {
      title: 'Check-in event',
      city: 'Lagos',
      venue: 'Entry Hall',
      startsAt: new Date(clock().getTime() + startsInDays * DAY).toISOString(),
    },
  });
  const event = eventResponse.body;
  const tierResponse = await app.call('POST', `/api/events/${event.id}/tiers`, {
    token: organizer.body.token,
    body: { name: 'General', priceCents: 5000, capacity: 20 },
  });
  const publish = await app.call('POST', `/api/events/${event.id}/publish`, {
    token: organizer.body.token,
  });
  assert.equal(publish.statusCode, 200);
  for (const assignedStaff of [staff, secondStaff]) {
    const assignment = await app.call('POST', `/api/events/${event.id}/staff`, {
      token: organizer.body.token,
      body: { email: assignedStaff.body.user.email },
    });
    assert.equal(assignment.statusCode, 201);
  }
  const created = await app.call('POST', '/api/bookings', {
    token: attendee.body.token,
    body: { tierId: tierResponse.body.id, quantity: 1 },
  });
  const paid = await app.call('POST', `/api/bookings/${created.body.reference}/pay`, {
    token: attendee.body.token,
    body: { paymentToken: 'tok_success' },
  });
  assert.equal(paid.statusCode, 200);
  return {
    organizer,
    attendee,
    staff,
    secondStaff,
    event,
    tier: tierResponse.body,
    booking: paid.body,
  };
}

function scan(app, token, eventId, code) {
  return app.call('POST', '/api/checkin', {
    token,
    body: { eventId, code },
  });
}

test('ticket codes sign only a valid reference and reject edits, other secrets, and malformed input', () => {
  const reference = 'K7PR-DMRX';
  const secret = TEST_TICKET_SECRET;
  const code = signTicket(reference, secret, { now: () => Date.UTC(2027, 0, 1) });
  assert.deepEqual(verifyTicket(code, secret), {
    reference,
    issuedAt: '2027-01-01T00:00:00.000Z',
  });

  const [, issuedAt, signature] = code.split('.');
  assert.equal(verifyTicket(`K7PR-DMRY.${issuedAt}.${signature}`, secret), null);
  const editedSignature = `${code.slice(0, -1)}${code.endsWith('A') ? 'B' : 'A'}`;
  assert.equal(verifyTicket(editedSignature, secret), null);
  assert.equal(verifyTicket(code, `${secret}-other`), null);
  assert.equal(verifyTicket('garbage', secret), null);
  assert.equal(verifyTicket(`${code}x`, secret), null);
  assert.equal(verifyTicket(reference, secret), null);
  assert.throws(() => signTicket(reference, 'short'), /at least 16 characters/);
  assert.throws(() => verifyTicket(code, 'short'), /at least 16 characters/);
});

test('paid booking responses include a QR-safe ticket code without attendee identity', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: TEST_TICKET_SECRET });
  const { attendee, booking } = await createPaidTicket(app, clock);

  assert.equal(typeof booking.ticketCode, 'string');
  assert.equal(booking.ticketCode.includes('Check-in Attendee'), false);
  assert.equal(booking.ticketCode.includes(attendee.body.user.email), false);
  assert.ok(verifyTicket(booking.ticketCode, TEST_TICKET_SECRET));

  const fetched = await app.call('GET', `/api/bookings/${booking.reference}`, {
    token: attendee.body.token,
  });
  const listed = await app.call('GET', '/api/bookings', { token: attendee.body.token });
  assert.equal(typeof fetched.body.ticketCode, 'string');
  assert.equal(typeof listed.body.bookings[0].ticketCode, 'string');
});

test('staff scans admit once and return the first-use time on a duplicate scan', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: TEST_TICKET_SECRET });
  const { attendee, staff, event, booking } = await createPaidTicket(app, clock);

  clock.advance(3 * 60 * 1000);
  const first = await scan(app, staff.body.token, event.id, booking.ticketCode);
  assert.equal(first.statusCode, 200);
  assert.deepEqual(first.body, {
    admitted: true,
    reference: booking.reference,
    quantity: 1,
    tierName: 'General',
    checkedInAt: clock().toISOString(),
  });
  const second = await scan(app, staff.body.token, event.id, booking.ticketCode);
  assert.equal(second.statusCode, 409);
  assert.equal(second.body.error.code, 'ALREADY_CHECKED_IN');
  assert.equal(second.body.error.details.firstUsedAt, first.body.checkedInAt);

  const fetched = await app.call('GET', `/api/bookings/${booking.reference}`, {
    token: attendee.body.token,
  });
  assert.equal(fetched.body.status, 'checked_in');
  assert.equal(fetched.body.checkedInAt, first.body.checkedInAt);
  assert.equal(verifyTicket(fetched.body.ticketCode, TEST_TICKET_SECRET).reference, booking.reference);
});

test('invalid ticket formats and codes signed with a guessed secret return 400 INVALID_TICKET', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: TEST_TICKET_SECRET });
  const { staff, event, booking } = await createPaidTicket(app, clock);
  const guessedCode = signTicket(booking.reference, 'guessed-ticket-secret-for-tests');

  for (const code of [
    guessedCode,
    `${booking.ticketCode}x`,
    'made-up',
    booking.reference,
    signTicket('K7PR-DMRX', TEST_TICKET_SECRET),
  ]) {
    const response = await scan(app, staff.body.token, event.id, code);
    assert.equal(response.statusCode, 400);
    assert.equal(response.body.error.code, 'INVALID_TICKET');
  }
  const missingEvent = await scan(app, staff.body.token, '', booking.ticketCode);
  assert.equal(missingEvent.statusCode, 400);
  assert.equal(missingEvent.body.error.code, 'VALIDATION');
});

test('pending, cancelled tickets and tickets for another event are rejected distinctly', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: TEST_TICKET_SECRET });
  const { attendee, staff, event, tier, booking } = await createPaidTicket(app, clock);

  const wrongEvent = await scan(app, staff.body.token, 'different-event', booking.ticketCode);
  assert.equal(wrongEvent.statusCode, 409);
  assert.equal(wrongEvent.body.error.code, 'WRONG_EVENT');

  const pending = await app.call('POST', '/api/bookings', {
    token: attendee.body.token,
    body: { tierId: tier.id, quantity: 1 },
  });
  const pendingCode = signTicket(pending.body.reference, TEST_TICKET_SECRET);
  const notPaid = await scan(app, staff.body.token, event.id, pendingCode);
  assert.equal(notPaid.statusCode, 409);
  assert.equal(notPaid.body.error.code, 'NOT_PAID');

  const cancelled = await app.call('POST', `/api/bookings/${booking.reference}/cancel`, {
    token: attendee.body.token,
  });
  assert.equal(cancelled.statusCode, 200);
  const cancelledTicket = await scan(app, staff.body.token, event.id, booking.ticketCode);
  assert.equal(cancelledTicket.statusCode, 409);
  assert.equal(cancelledTicket.body.error.code, 'TICKET_CANCELLED');
});

test('attendees and non-owner organizers cannot scan, event owners can, and missing auth returns 401', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: TEST_TICKET_SECRET });
  const { organizer, attendee, staff, event, booking } = await createPaidTicket(app, clock);
  const otherOrganizer = await app.signup('Other Organizer', 'organizer');

  for (const user of [attendee, otherOrganizer]) {
    const response = await scan(app, user.body.token, event.id, booking.ticketCode);
    assert.equal(response.statusCode, 403);
    assert.equal(response.body.error.code, 'FORBIDDEN');
  }
  const ownerScan = await scan(app, organizer.body.token, event.id, booking.ticketCode);
  assert.equal(ownerScan.statusCode, 200);
  const unauthenticated = await app.call('POST', '/api/checkin', {
    body: { eventId: event.id, code: booking.ticketCode },
  });
  assert.equal(unauthenticated.statusCode, 401);
  assert.equal(unauthenticated.body.error.code, 'UNAUTHENTICATED');
  assert.equal(staff.body.user.role, 'staff');
});

test('ten simultaneous scans admit exactly one request', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, { clock, ticketSecret: TEST_TICKET_SECRET });
  const { staff, secondStaff, event, booking } = await createPaidTicket(app, clock);

  const responses = await Promise.all(Array.from({ length: 10 }, (_, index) =>
    scan(app, index % 2 === 0 ? staff.body.token : secondStaff.body.token, event.id, booking.ticketCode)
  ));
  assert.equal(responses.filter((response) => response.statusCode === 200).length, 1);
  assert.equal(responses.filter((response) =>
    response.statusCode === 409 && response.body.error.code === 'ALREADY_CHECKED_IN'
  ).length, 9);
});

test('login and check-in rate limits return 429 and Retry-After', async (t) => {
  const clock = createFakeClock('2027-01-01T00:00:00.000Z');
  const app = await startApp(t, {
    clock,
    ticketSecret: TEST_TICKET_SECRET,
    rateLimits: {
      login: { max: 3, windowMs: 60000 },
      checkin: { max: 3, windowMs: 60000 },
    },
  });

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await app.call('POST', '/api/auth/login', {
      body: { email: 'missing@example.test', password: 'wrong-password' },
    });
    assert.equal(response.statusCode, 401);
  }
  const limitedLogin = await app.call('POST', '/api/auth/login', {
    body: { email: 'missing@example.test', password: 'wrong-password' },
  });
  assert.equal(limitedLogin.statusCode, 429);
  assert.equal(limitedLogin.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(limitedLogin.headers['retry-after']) > 0);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const response = await app.call('POST', '/api/checkin', {
      body: { eventId: 'event', code: 'code' },
    });
    assert.equal(response.statusCode, 401);
  }
  const limitedCheckin = await app.call('POST', '/api/checkin', {
    body: { eventId: 'event', code: 'code' },
  });
  assert.equal(limitedCheckin.statusCode, 429);
  assert.equal(limitedCheckin.body.error.code, 'RATE_LIMITED');
  assert.ok(Number(limitedCheckin.headers['retry-after']) > 0);
});

test('all static, API, and error responses include restrictive security headers', async (t) => {
  const app = await startApp(t, { ticketSecret: TEST_TICKET_SECRET });
  const responses = await Promise.all([
    app.call('GET', '/'),
    app.call('GET', '/api/events'),
    app.call('GET', '/api/unknown'),
    app.call('GET', '/js/api.js'),
  ]);
  for (const response of responses) {
    const policy = response.headers['content-security-policy'];
    assert.equal(
      policy,
      "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' https://ik.imagekit.io; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
    assert.doesNotMatch(policy, /unsafe-inline/);
    assert.equal(response.headers['x-content-type-options'], 'nosniff');
    assert.equal(response.headers['referrer-policy'], 'no-referrer');
    assert.equal(response.headers['x-frame-options'], 'DENY');
  }
});

test('production server refuses missing secrets and the env template has no values', () => {
  assert.throws(() => createApp({
    authSecret: 'same-secure-secret-for-auth',
    ticketSecret: 'same-secure-secret-for-auth',
  }), /must be different/);

  const env = { ...process.env };
  delete env.AUTH_SECRET;
  delete env.TICKET_SECRET;
  env.DATABASE_PATH = path.join(TEST_DIRECTORY, 'data', 'unused-test.db');
  const result = spawnSync(process.execPath, ['src/server.js'], {
    cwd: TEST_DIRECTORY,
    env,
    encoding: 'utf8',
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /AUTH_SECRET must be set/);
  assert.match(result.stderr, /TICKET_SECRET must be set/);
  assert.match(result.stderr, /node:crypto/);

  const invalidServerSecrets = spawnSync(process.execPath, ['src/server.js'], {
    cwd: TEST_DIRECTORY,
    env: {
      ...env,
      AUTH_SECRET: 'too-short',
      TICKET_SECRET: 'too-short-also',
    },
    encoding: 'utf8',
  });
  assert.equal(invalidServerSecrets.status, 1);
  assert.match(invalidServerSecrets.stderr, /at least 16 characters/);

  const equalServerSecrets = spawnSync(process.execPath, ['src/server.js'], {
    cwd: TEST_DIRECTORY,
    env: {
      ...env,
      AUTH_SECRET: TEST_TICKET_SECRET,
      TICKET_SECRET: TEST_TICKET_SECRET,
    },
    encoding: 'utf8',
  });
  assert.equal(equalServerSecrets.status, 1);
  assert.match(equalServerSecrets.stderr, /must be different/);

  const ignore = readFileSync(path.join(TEST_DIRECTORY, '.gitignore'), 'utf8');
  assert.ok(ignore.split(/\r?\n/).some((line) => line.trim() === '.env'));
  const envExample = readFileSync(path.join(TEST_DIRECTORY, '.env.example'), 'utf8');
  assert.match(envExample, /^SEED_PASSWORD=$/m);
  for (const line of envExample.split(/\r?\n/).filter((entry) => /^[A-Za-z_][A-Za-z0-9_]*=/.test(entry))) {
    assert.equal(line.slice(line.indexOf('=') + 1), '', `${line} should not contain a value`);
  }
});
