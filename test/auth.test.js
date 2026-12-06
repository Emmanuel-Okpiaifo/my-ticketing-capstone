import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { closeDatabase, openDatabase } from '../src/db/connection.js';
import { hashPassword, verifyPassword } from '../src/lib/password.js';
import { signToken, verifyToken } from '../src/lib/token.js';
import { startApp } from './helpers/http.js';
import { TEST_AUTH_SECRET } from './helpers/auth.js';

function noneAlgorithmToken() {
  const header = Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify({ sub: 'user', role: 'attendee', exp: 9999999999 }))
    .toString('base64url');
  const content = `${header}.${payload}`;
  const signature = createHmac('sha256', TEST_AUTH_SECRET).update(content).digest('base64url');
  return `${content}.${signature}`;
}

test('password hashes have a random salt and verify with scrypt', async () => {
  const first = await hashPassword('a-secure-password');
  const second = await hashPassword('a-secure-password');

  assert.match(first, /^scrypt:[A-Za-z0-9+/]{22}==:[A-Za-z0-9+/]{86}==$/);
  assert.notEqual(first, second);
  assert.equal(await verifyPassword('a-secure-password', first), true);
  assert.equal(await verifyPassword('another-password', first), false);
});

test('HS256 tokens reject edited, wrong-secret, expired and none-algorithm tokens', () => {
  const valid = signToken({ sub: 'user-1', role: 'attendee' }, TEST_AUTH_SECRET, {
    now: () => 1_000_000,
  });
  const edited = `${valid.slice(0, -1)}${valid.endsWith('A') ? 'B' : 'A'}`;
  const expired = signToken({ sub: 'user-1', role: 'attendee' }, TEST_AUTH_SECRET, {
    now: () => 0,
    expiresInSeconds: 1,
  });

  assert.equal(
    verifyToken(valid, TEST_AUTH_SECRET, { now: () => 1_000_000 }).sub,
    'user-1',
  );
  assert.equal(verifyToken(valid, 'different-test-secret-value'), null);
  assert.equal(verifyToken(edited, TEST_AUTH_SECRET), null);
  assert.equal(verifyToken(expired, TEST_AUTH_SECRET, { now: () => 2_000 }), null);
  assert.equal(verifyToken(noneAlgorithmToken(), TEST_AUTH_SECRET), null);
  assert.equal(verifyToken('not.a.jwt.extra', TEST_AUTH_SECRET), null);
});

test('signup stores only a scrypt hash and returns a token without the password', async (t) => {
  const app = await startApp(t);
  const password = 'correct-horse-battery';
  const response = await app.call('POST', '/api/auth/signup', {
    body: {
      name: 'Ada Attendee',
      email: 'Ada@Example.Test',
      password,
    },
  });

  assert.equal(response.statusCode, 201);
  assert.equal(response.body.user.email, 'ada@example.test');
  assert.equal(response.body.user.role, 'attendee');
  assert.equal(typeof response.body.token, 'string');
  assert.equal(JSON.stringify(response.body).includes(password), false);
  const stored = app.database.prepare(
    'SELECT name, email, role, password_hash FROM users WHERE id = ?',
  ).get(response.body.user.id);
  assert.equal(stored.email, 'ada@example.test');
  assert.match(stored.password_hash, /^scrypt:/);
  assert.equal(await verifyPassword(password, stored.password_hash), true);
  assert.equal(Object.hasOwn(stored, 'password'), false);
  const me = await app.call('GET', '/api/auth/me', { token: response.body.token });
  assert.deepEqual(me.body, { user: response.body.user });
});

test('signup validates short passwords and rejects email duplicates case-insensitively', async (t) => {
  const app = await startApp(t);
  const shortPassword = await app.call('POST', '/api/auth/signup', {
    body: { name: 'User', email: 'user@example.test', password: 'short' },
  });
  assert.equal(shortPassword.statusCode, 400);
  assert.equal(shortPassword.body.error.code, 'VALIDATION');

  const first = await app.call('POST', '/api/auth/signup', {
    body: { name: 'First User', email: 'User@Example.Test', password: 'valid-password' },
  });
  const duplicate = await app.call('POST', '/api/auth/signup', {
    body: { name: 'Second User', email: 'user@example.test', password: 'another-password' },
  });
  assert.equal(first.statusCode, 201);
  assert.equal(duplicate.statusCode, 409);
  assert.equal(duplicate.body.error.code, 'EMAIL_TAKEN');
});

test('login succeeds and wrong or unknown credentials return identical errors', async (t) => {
  const app = await startApp(t);
  const created = await app.call('POST', '/api/auth/signup', {
    body: {
      name: 'Login User',
      email: 'login@example.test',
      password: 'correct-password',
    },
  });
  const login = await app.call('POST', '/api/auth/login', {
    body: { email: 'LOGIN@example.test', password: 'correct-password' },
  });
  assert.equal(login.statusCode, 200);
  assert.equal(login.body.user.email, 'login@example.test');
  assert.equal(typeof login.body.token, 'string');
  assert.equal(created.statusCode, 201);

  const wrongPassword = await app.call('POST', '/api/auth/login', {
    body: { email: 'login@example.test', password: 'wrong-password' },
  });
  const unknownEmail = await app.call('POST', '/api/auth/login', {
    body: { email: 'unknown@example.test', password: 'wrong-password' },
  });
  assert.equal(wrongPassword.statusCode, 401);
  assert.equal(unknownEmail.statusCode, 401);
  assert.deepEqual(wrongPassword.body, unknownEmail.body);
  assert.deepEqual(wrongPassword.body.error, {
    code: 'INVALID_CREDENTIALS',
    message: 'Email or password is incorrect.',
  });
});

test('missing, edited and expired bearer tokens are unauthenticated', async (t) => {
  const app = await startApp(t);
  const organizer = await app.signup('Organizer', 'organizer');
  // Change the FIRST signature character, and always to a different one.
  // The old version set the last character to 'A', which was already 'A'
  // about 1 time in 16, so the "edited" token was valid and the test flaked.
  const [header, payload, signature] = organizer.body.token.split('.');
  const editedToken = `${header}.${payload}.${signature[0] === 'A' ? 'B' : 'A'}${signature.slice(1)}`;
  const expiredToken = signToken(
    { sub: organizer.body.user.id, role: 'organizer' },
    TEST_AUTH_SECRET,
    { now: () => 0, expiresInSeconds: 1 },
  );

  for (const token of [undefined, editedToken, expiredToken]) {
    const response = await app.call('GET', '/api/auth/me', { token });
    assert.equal(response.statusCode, 401);
    assert.equal(response.body.error.code, 'UNAUTHENTICATED');
  }
});

test('role and ownership checks protect event and booking data', async (t) => {
  const app = await startApp(t);
  const organizerA = await app.signup('Organizer A', 'organizer');
  const organizerB = await app.signup('Organizer B', 'organizer');
  const attendeeA = await app.signup('Attendee A');
  const attendeeB = await app.signup('Attendee B');
  const auth = (result) => result.body.token;
  const headers = (token, body) => ({ token, ...(body ? { body } : {}) });

  const attendeeEvent = await app.call('POST', '/api/events', {
    ...headers(auth(attendeeA), {
      title: 'Forbidden event',
      city: 'Lagos',
      venue: 'Hall',
      startsAt: '2027-01-10',
    }),
  });
  assert.equal(attendeeEvent.statusCode, 403);
  assert.equal(attendeeEvent.body.error.code, 'FORBIDDEN');

  const created = await app.call('POST', '/api/events', {
    token: auth(organizerA),
    body: { title: 'Private draft', city: 'Lagos', venue: 'Hall', startsAt: '2027-01-10' },
  });
  const eventId = created.body.id;
  const publicDraft = await app.call('GET', `/api/events/${eventId}`);
  const attendeeDraft = await app.call('GET', `/api/events/${eventId}`, {
    token: auth(attendeeA),
  });
  const ownerDraft = await app.call('GET', `/api/events/${eventId}`, {
    token: auth(organizerA),
  });
  assert.equal(publicDraft.statusCode, 404);
  assert.equal(attendeeDraft.statusCode, 404);
  assert.equal(ownerDraft.statusCode, 200);

  const tier = await app.call('POST', `/api/events/${eventId}/tiers`, {
    token: auth(organizerA),
    body: { name: 'General', priceCents: 5000, capacity: 3 },
  });
  const forbiddenTier = await app.call('POST', `/api/events/${eventId}/tiers`, {
    token: auth(organizerB),
    body: { name: 'Other', priceCents: 5000, capacity: 1 },
  });
  assert.equal(forbiddenTier.statusCode, 403);
  assert.equal(forbiddenTier.body.error.code, 'FORBIDDEN');

  const published = await app.call('POST', `/api/events/${eventId}/publish`, {
    token: auth(organizerA),
  });
  assert.equal(published.statusCode, 200);

  const booking = await app.call('POST', '/api/bookings', {
    token: auth(attendeeA),
    body: { tierId: tier.body.id, quantity: 1 },
  });
  const forbiddenUnpublish = await app.call('POST', `/api/events/${eventId}/unpublish`, {
    token: auth(organizerB),
  });
  assert.equal(forbiddenUnpublish.statusCode, 403);
  assert.equal(forbiddenUnpublish.body.error.code, 'FORBIDDEN');

  const forbiddenBooking = await app.call('GET', `/api/bookings/${booking.body.reference}`, {
    token: auth(attendeeB),
  });
  const attendeeABookings = await app.call('GET', '/api/bookings', { token: auth(attendeeA) });
  const attendeeBBookings = await app.call('GET', '/api/bookings', { token: auth(attendeeB) });
  assert.equal(forbiddenBooking.statusCode, 403);
  assert.equal(forbiddenBooking.body.error.code, 'FORBIDDEN');
  assert.equal(attendeeABookings.body.bookings.length, 1);
  assert.equal(attendeeABookings.body.bookings[0].event.title, 'Private draft');
  assert.equal(attendeeABookings.body.bookings[0].tierName, 'General');
  assert.deepEqual(attendeeBBookings.body.bookings, []);
});

test('opening a legacy users table adds password_hash', (t) => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'ticketing-build7-migration-'));
  const databasePath = path.join(directory, 'legacy.db');
  t.after(() => rmSync(directory, { recursive: true, force: true }));

  const legacy = new DatabaseSync(databasePath);
  legacy.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      email TEXT NOT NULL UNIQUE,
      role TEXT NOT NULL
    )
  `);
  legacy.close();

  const database = openDatabase(databasePath);
  try {
    const columns = database.prepare('PRAGMA table_info(users)').all();
    assert.ok(columns.some((column) => column.name === 'password_hash'));
  } finally {
    closeDatabase(database);
  }
});
