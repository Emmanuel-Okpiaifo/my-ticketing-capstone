import { createHmac, timingSafeEqual } from 'node:crypto';

const REFERENCE_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{4}$/;
const SIGNATURE_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function assertSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new TypeError('Ticket secret must be at least 16 characters.');
  }
}

function signatureFor(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function signTicket(reference, secret, { now = Date.now } = {}) {
  assertSecret(secret);
  if (typeof reference !== 'string' || !REFERENCE_PATTERN.test(reference)) {
    throw new TypeError('Ticket reference is invalid.');
  }
  if (typeof now !== 'function') {
    throw new TypeError('Ticket clock must be a function.');
  }
  const timestamp = now();
  if (!Number.isFinite(timestamp) || timestamp < 0) {
    throw new TypeError('Ticket clock must return a non-negative timestamp.');
  }
  const seconds = Math.floor(timestamp / 1000);
  if (seconds > 8_640_000_000_000) {
    throw new TypeError('Ticket clock returned a timestamp outside the supported date range.');
  }
  const issuedAt = seconds.toString(36);
  const payload = `${reference}.${issuedAt}`;
  return `${payload}.${signatureFor(payload, secret)}`;
}

export function verifyTicket(code, secret) {
  assertSecret(secret);
  if (typeof code !== 'string') {
    return null;
  }
  const parts = code.split('.');
  if (parts.length !== 3) {
    return null;
  }
  const [reference, issuedAt, signature] = parts;
  if (
    !REFERENCE_PATTERN.test(reference) ||
    !/^[0-9a-z]+$/.test(issuedAt) ||
    !SIGNATURE_PATTERN.test(signature)
  ) {
    return null;
  }
  const seconds = Number.parseInt(issuedAt, 36);
  if (
    !Number.isSafeInteger(seconds) ||
    seconds < 0 ||
    seconds > 8_640_000_000_000 ||
    seconds.toString(36) !== issuedAt
  ) {
    return null;
  }
  const payload = `${reference}.${issuedAt}`;
  const expected = Buffer.from(signatureFor(payload, secret));
  const actual = Buffer.from(signature);
  if (actual.length !== expected.length || !timingSafeEqual(actual, expected)) {
    return null;
  }
  return {
    reference,
    issuedAt: new Date(seconds * 1000).toISOString(),
  };
}
