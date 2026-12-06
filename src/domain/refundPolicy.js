import { DomainError } from './errors.js';
import { DAY } from '../lib/clock.js';

function timestamp(value, label) {
  const parsed = value instanceof Date
    ? value.getTime()
    : typeof value === 'string'
      ? Date.parse(value)
      : Number.NaN;
  if (!Number.isFinite(parsed)) {
    throw new DomainError(`${label} must be a valid date.`, 'VALIDATION');
  }
  return parsed;
}

export function calculateRefund({ amountCents, startsAt, now } = {}) {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new DomainError('amountCents must be a non-negative whole number.', 'VALIDATION');
  }
  const startsAtMs = timestamp(startsAt, 'Event start');
  const nowMs = timestamp(now, 'Current time');
  if (nowMs >= startsAtMs) {
    throw new DomainError('The event has already started.', 'EVENT_STARTED');
  }

  const timeUntilStart = startsAtMs - nowMs;
  const percent = timeUntilStart >= 7 * DAY ? 100 : timeUntilStart >= 2 * DAY ? 50 : 0;
  const refundCents = Number(BigInt(amountCents) * BigInt(percent) / 100n);
  return {
    amountCents,
    percent,
    refundCents,
  };
}
