import { DomainError } from '../domain/errors.js';
import { systemClock } from '../lib/clock.js';
import { verifyTicket } from '../lib/ticketToken.js';

function asDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('The clock must return a valid Date.');
  }
  return date;
}

export function createCheckinService({ repository, ticketSecret, clock = systemClock } = {}) {
  if (
    !repository ||
    typeof repository.getBooking !== 'function' ||
    typeof repository.getTier !== 'function' ||
    typeof repository.checkInBooking !== 'function'
  ) {
    throw new TypeError('A check-in repository is required.');
  }
  if (typeof ticketSecret !== 'string' || ticketSecret.length < 16) {
    throw new TypeError('A ticket secret of at least 16 characters is required.');
  }
  if (typeof clock !== 'function') {
    throw new TypeError('A clock function is required.');
  }

  return {
    async checkIn({ eventId, code } = {}, staffId) {
      if (typeof eventId !== 'string' || eventId.trim() === '') {
        throw new DomainError('eventId is required.', 'VALIDATION');
      }
      const verified = verifyTicket(code, ticketSecret);
      if (!verified) {
        throw new DomainError('Ticket code is invalid.', 'INVALID_TICKET');
      }
      const booking = await repository.getBooking(verified.reference);
      if (!booking) {
        throw new DomainError('Ticket code is invalid.', 'INVALID_TICKET');
      }
      if (booking.eventId !== eventId) {
        throw new DomainError('This ticket is for a different event.', 'WRONG_EVENT');
      }

      const checkedInAt = asDate(clock()).toISOString();
      if (await repository.checkInBooking(booking.reference, checkedInAt, staffId)) {
        const tier = await repository.getTier(booking.eventId, booking.tierId);
        return {
          admitted: true,
          reference: booking.reference,
          quantity: booking.quantity,
          tierName: tier?.name ?? null,
          checkedInAt,
        };
      }

      const currentBooking = await repository.getBooking(booking.reference);
      if (currentBooking?.status === 'checked_in') {
        const error = new DomainError('This ticket has already been checked in.', 'ALREADY_CHECKED_IN');
        error.details = { firstUsedAt: currentBooking.checkedInAt };
        throw error;
      }
      if (currentBooking?.status === 'cancelled' || currentBooking?.status === 'refunded') {
        throw new DomainError('This ticket has been cancelled.', 'TICKET_CANCELLED');
      }
      throw new DomainError('This ticket has not been paid.', 'NOT_PAID');
    },
  };
}
