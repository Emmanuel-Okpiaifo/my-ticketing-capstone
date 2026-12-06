import { DomainError } from '../domain/errors.js';
import { MINUTE, systemClock } from '../lib/clock.js';

function currentDate(clock) {
  const value = clock();
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('The clock must return a valid Date.');
  }
  return date;
}

export function createSeatService({ repository, clock = systemClock, offerMinutes = 15 } = {}) {
  if (
    !repository ||
    typeof repository.releaseSeats !== 'function' ||
    typeof repository.reserveSeats !== 'function' ||
    typeof repository.listWaitingForTier !== 'function' ||
    typeof repository.transitionWaitlistEntry !== 'function'
  ) {
    throw new TypeError('A repository with seat and waitlist operations is required.');
  }
  if (typeof clock !== 'function') {
    throw new TypeError('A clock function is required.');
  }
  if (!Number.isSafeInteger(offerMinutes) || offerMinutes < 1) {
    throw new TypeError('offerMinutes must be a positive safe integer.');
  }

  async function releaseSeats(eventId, tierId, quantity) {
    const released = await repository.releaseSeats(eventId, tierId, quantity);
    if (!released) {
      throw new DomainError('The booking seats could not be released.', 'INVALID_STATE');
    }
  }

  async function offerToWaitlist(eventId, tierId) {
    let offeredCount = 0;
    while (true) {
      const waiting = await repository.listWaitingForTier(tierId);
      const entry = waiting[0];
      if (!entry) {
        return offeredCount;
      }

      const reserved = await repository.reserveSeats(eventId, tierId, entry.quantity);
      if (!reserved) {
        return offeredCount;
      }

      const offeredAt = currentDate(clock);
      const offerExpiresAt = new Date(
        offeredAt.getTime() + offerMinutes * MINUTE,
      ).toISOString();
      const transitioned = await repository.transitionWaitlistEntry(entry.id, 'waiting', {
        status: 'offered',
        offeredAt: offeredAt.toISOString(),
        offerExpiresAt,
      });
      if (!transitioned) {
        await releaseSeats(eventId, tierId, entry.quantity);
        continue;
      }
      offeredCount += 1;
    }
  }

  async function freeSeats(eventId, tierId, quantity) {
    if (
      typeof eventId !== 'string' ||
      typeof tierId !== 'string' ||
      !Number.isSafeInteger(quantity) ||
      quantity < 1
    ) {
      throw new DomainError('Seat release details are invalid.', 'VALIDATION');
    }
    await releaseSeats(eventId, tierId, quantity);
    await offerToWaitlist(eventId, tierId);
    return true;
  }

  return {
    freeSeats,

    async offerToWaitlist(eventId, tierId) {
      if (typeof eventId !== 'string' || typeof tierId !== 'string') {
        throw new DomainError('Event and tier ids must be strings.', 'VALIDATION');
      }
      return offerToWaitlist(eventId, tierId);
    },

    async expireOffer(entry) {
      if (!entry || typeof entry !== 'object' || typeof entry.id !== 'string') {
        throw new DomainError('A waitlist offer is required.', 'VALIDATION');
      }
      const transitioned = await repository.transitionWaitlistEntry(entry.id, 'offered', {
        status: 'expired',
      });
      if (!transitioned) {
        return false;
      }
      await freeSeats(entry.eventId, entry.tierId, entry.quantity);
      return true;
    },
  };
}
