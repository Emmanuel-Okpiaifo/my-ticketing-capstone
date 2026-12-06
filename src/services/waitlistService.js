import { DomainError } from '../domain/errors.js';
import { newId } from '../domain/ids.js';

function currentDate(clock) {
  const value = clock();
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('The clock must return a valid Date.');
  }
  return date;
}

function isUniqueConstraint(error) {
  return error?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    (typeof error?.message === 'string' && /UNIQUE constraint failed/i.test(error.message));
}

function offerExpiredError() {
  return new DomainError('The waitlist offer has expired.', 'OFFER_EXPIRED');
}

function assertEventNotStarted(event, now) {
  if (Date.parse(event.date) <= now.getTime()) {
    throw new DomainError('The event has already started.', 'EVENT_STARTED');
  }
}

export function createWaitlistService({ repository, seatService, bookingService, clock } = {}) {
  if (
    !repository ||
    typeof repository.findTier !== 'function' ||
    typeof repository.findActiveWaitlistEntry !== 'function' ||
    typeof repository.insertWaitlistEntry !== 'function' ||
    typeof repository.findWaitlistEntry !== 'function' ||
    typeof repository.listWaitingForTier !== 'function' ||
    typeof repository.listWaitlistForUser !== 'function' ||
    typeof repository.transitionWaitlistEntry !== 'function' ||
    typeof repository.getEvent !== 'function' ||
    typeof repository.getTier !== 'function'
  ) {
    throw new TypeError('A repository with waitlist methods is required.');
  }
  if (
    typeof seatService?.freeSeats !== 'function' ||
    typeof seatService?.offerToWaitlist !== 'function' ||
    typeof seatService?.expireOffer !== 'function'
  ) {
    throw new TypeError('A seat service with offer methods is required.');
  }
  if (typeof bookingService?.createForHeldSeats !== 'function') {
    throw new TypeError('A booking service with createForHeldSeats() is required.');
  }
  if (typeof clock !== 'function') {
    throw new TypeError('A clock function is required.');
  }

  async function positionFor(entry) {
    if (entry.status !== 'waiting') {
      return null;
    }
    const waiting = await repository.listWaitingForTier(entry.tierId);
    const index = waiting.findIndex((candidate) => candidate.id === entry.id);
    return index < 0 ? null : index + 1;
  }

  return {
    async join(input, userId) {
      if (input === null || typeof input !== 'object' || Array.isArray(input)) {
        throw new DomainError('Waitlist details must be an object.', 'VALIDATION');
      }
      if (typeof input.tierId !== 'string' || input.tierId.trim() === '') {
        throw new DomainError('tierId must be a non-empty string.', 'VALIDATION');
      }
      const quantity = input.quantity === undefined ? 1 : input.quantity;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
        throw new DomainError('Waitlist quantity must be an integer from 1 to 10.', 'VALIDATION');
      }
      const tierResult = await repository.findTier(input.tierId);
      if (!tierResult) {
        throw new DomainError(`Ticket tier "${input.tierId}" was not found.`, 'NOT_FOUND');
      }
      if (!tierResult.event.published) {
        throw new DomainError('The event is not published.', 'INVALID_STATE');
      }
      const now = currentDate(clock);
      assertEventNotStarted(tierResult.event, now);
      if (await repository.findActiveWaitlistEntry(input.tierId, userId)) {
        throw new DomainError('You are already on this waitlist.', 'ALREADY_ON_WAITLIST');
      }
      if (tierResult.tier.remaining >= quantity) {
        throw new DomainError('Tickets are still available for this tier.', 'NOT_SOLD_OUT');
      }

      const entry = {
        id: newId(),
        eventId: tierResult.event.id,
        tierId: tierResult.tier.id,
        userId,
        quantity,
        status: 'waiting',
        createdAt: now.toISOString(),
        offeredAt: null,
        offerExpiresAt: null,
      };
      try {
        await repository.insertWaitlistEntry(entry);
      } catch (error) {
        if (isUniqueConstraint(error)) {
          throw new DomainError('You are already on this waitlist.', 'ALREADY_ON_WAITLIST');
        }
        throw error;
      }

      await seatService.offerToWaitlist(entry.eventId, entry.tierId);
      const saved = await repository.findWaitlistEntry(entry.id);
      return { ...saved, position: await positionFor(saved) };
    },

    async listMine(userId) {
      const entries = await repository.listWaitlistForUser(userId);
      return Promise.all(entries.map(async (entry) => {
        const [position, event, tier] = await Promise.all([
          positionFor(entry),
          repository.getEvent(entry.eventId),
          repository.getTier(entry.eventId, entry.tierId),
        ]);
        return {
          ...entry,
          position,
          tierName: tier?.name ?? null,
          event: event
            ? {
                id: event.id,
                title: event.title,
                city: event.city,
                venue: event.venue,
                startsAt: event.date,
              }
            : null,
        };
      }));
    },

    async accept(entryId, userId) {
      const entry = await repository.findWaitlistEntry(entryId);
      if (!entry) {
        throw new DomainError(`Waitlist entry "${entryId}" was not found.`, 'NOT_FOUND');
      }
      if (entry.userId !== userId) {
        throw new DomainError('You are not allowed to accept this offer.', 'FORBIDDEN');
      }
      const event = await repository.getEvent(entry.eventId);
      if (!event) {
        throw new DomainError(`Event "${entry.eventId}" was not found.`, 'NOT_FOUND');
      }
      assertEventNotStarted(event, currentDate(clock));
      if (entry.status === 'expired') {
        throw offerExpiredError();
      }
      if (entry.status !== 'offered') {
        throw new DomainError('This waitlist entry has no active offer.', 'INVALID_STATE');
      }

      const now = currentDate(clock);
      const expiresAt = Date.parse(entry.offerExpiresAt);
      if (!Number.isFinite(expiresAt) || now.getTime() >= expiresAt) {
        await seatService.expireOffer(entry);
        throw offerExpiredError();
      }

      const transitioned = await repository.transitionWaitlistEntry(
        entry.id,
        'offered',
        { status: 'accepted' },
      );
      if (!transitioned) {
        const current = await repository.findWaitlistEntry(entry.id);
        if (current?.status === 'expired') {
          throw offerExpiredError();
        }
        throw new DomainError('The waitlist offer is no longer active.', 'INVALID_STATE');
      }

      try {
        return await bookingService.createForHeldSeats(entry, userId);
      } catch (error) {
        await seatService.freeSeats(entry.eventId, entry.tierId, entry.quantity);
        throw error;
      }
    },
  };
}
