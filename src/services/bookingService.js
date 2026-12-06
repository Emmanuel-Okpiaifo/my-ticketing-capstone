import { randomBytes } from 'node:crypto';
import {
  bookTickets as bookDomainTickets,
  createStore,
} from '../domain/inventory.js';
import { assertTransition } from '../domain/bookingStateMachine.js';
import { DomainError } from '../domain/errors.js';
import { calculateRefund } from '../domain/refundPolicy.js';
import { newId, newReference } from '../domain/ids.js';
import { MINUTE, systemClock } from '../lib/clock.js';
import { signTicket } from '../lib/ticketToken.js';
import { createSeatService } from './seatService.js';

function assertDependencies(repository, paymentGateway) {
  if (
    repository === null ||
    typeof repository !== 'object' ||
    typeof repository.findTier !== 'function' ||
    typeof repository.getEvent !== 'function' ||
    typeof repository.getTier !== 'function' ||
    typeof repository.getBooking !== 'function' ||
    typeof repository.saveBooking !== 'function' ||
    typeof repository.reserveSeats !== 'function' ||
    typeof repository.transitionBooking !== 'function' ||
    typeof repository.listPendingBookingsBefore !== 'function' ||
    typeof repository.listBookingsForUser !== 'function'
  ) {
    throw new TypeError('A booking repository is required.');
  }
  if (paymentGateway === null || typeof paymentGateway?.charge !== 'function') {
    throw new TypeError('A payment gateway with charge() is required.');
  }
}

function requireBookingOwner(booking, userId) {
  if (booking.userId !== userId) {
    throw new DomainError('You are not allowed to access this booking.', 'FORBIDDEN');
  }
}

function asDate(value) {
  const date = value instanceof Date ? new Date(value.getTime()) : new Date(value);
  if (!Number.isFinite(date.getTime())) {
    throw new TypeError('The clock must return a valid Date.');
  }
  return date;
}

function isPastHold(booking, now, holdMinutes) {
  const createdAt = Date.parse(booking.createdAt);
  return Number.isFinite(createdAt) && now.getTime() >= createdAt + holdMinutes * MINUTE;
}

function bookingExpiredError() {
  return new DomainError('The booking hold has expired.', 'BOOKING_EXPIRED');
}

function assertEventNotStarted(event, now) {
  if (Date.parse(event.date) <= now.getTime()) {
    throw new DomainError('The event has already started.', 'EVENT_STARTED');
  }
}

export function createBookingService(
  repository,
  paymentGateway,
  {
    clock = systemClock,
    holdMinutes = 10,
    seatService,
    ticketSecret = randomBytes(32).toString('base64url'),
  } = {},
) {
  assertDependencies(repository, paymentGateway);
  if (typeof clock !== 'function') {
    throw new TypeError('A clock function is required.');
  }
  if (typeof ticketSecret !== 'string' || ticketSecret.length < 16) {
    throw new TypeError('A ticket secret of at least 16 characters is required.');
  }
  if (!Number.isSafeInteger(holdMinutes) || holdMinutes < 1) {
    throw new TypeError('holdMinutes must be a positive safe integer.');
  }
  const seats = seatService ?? createSeatService({ repository, clock });
  if (typeof seats?.freeSeats !== 'function') {
    throw new TypeError('A seat service with freeSeats() is required.');
  }
  const paymentsInProgress = new Set();

  function withTicketCode(booking) {
    if (booking.status !== 'paid' && booking.status !== 'checked_in') {
      return booking;
    }
    return {
      ...booking,
      ticketCode: signTicket(booking.reference, ticketSecret, {
        now: () => asDate(clock()).getTime(),
      }),
    };
  }

  async function expireBooking(booking, now = asDate(clock())) {
    if (
      booking.status !== 'pending' ||
      !isPastHold(booking, now, holdMinutes)
    ) {
      return false;
    }
    const transitioned = await repository.transitionBooking(
      booking.reference,
      'pending',
      {
        status: 'cancelled',
        cancelledAt: now.toISOString(),
        cancelReason: 'expired',
      },
    );
    if (!transitioned) {
      return false;
    }
    await seats.freeSeats(booking.eventId, booking.tierId, booking.quantity);
    return true;
  }

  async function expireOldPendingBookings(now = asDate(clock())) {
    const cutoffIso = new Date(now.getTime() - holdMinutes * MINUTE).toISOString();
    const pending = await repository.listPendingBookingsBefore(cutoffIso);
    let expired = 0;
    for (const booking of pending) {
      if (await expireBooking(booking, now)) {
        expired += 1;
      }
    }
    return expired;
  }

  async function refundPayment(booking, amountCents) {
    if (typeof paymentGateway.refund !== 'function') {
      return { success: false };
    }
    return paymentGateway.refund({
      transactionId: booking.paymentId,
      amountCents,
      chargedCents: booking.totalCents,
    });
  }

  async function uniqueReference(candidate = newReference()) {
    let reference = candidate;
    while (await repository.getBooking(reference)) {
      reference = newReference();
    }
    return reference;
  }

  return {
    async create(input, userId) {
      if (typeof input?.tierId !== 'string' || input.tierId.trim() === '') {
        throw new DomainError('tierId must be a non-empty string.', 'VALIDATION');
      }
      const tierResult = await repository.findTier(input.tierId);
      if (!tierResult) {
        throw new DomainError(`Ticket tier "${input.tierId}" was not found.`, 'NOT_FOUND');
      }
      const now = asDate(clock());
      assertEventNotStarted(tierResult.event, now);
      const domainStore = createStore();
      domainStore.events.set(tierResult.event.id, tierResult.event);
      const booking = bookDomainTickets(domainStore, {
        eventId: tierResult.event.id,
        tierId: tierResult.tier.id,
        attendeeName: userId,
        quantity: input.quantity,
      });
      booking.userId = userId;

      const originalReference = booking.reference;
      booking.reference = await uniqueReference(booking.reference);
      if (booking.reference !== originalReference) {
        domainStore.bookingsByReference.delete(originalReference);
        domainStore.bookingsByReference.set(booking.reference, booking);
      }

      const createdAt = now.toISOString();
      const reserved = await repository.reserveSeats(
        tierResult.event.id,
        tierResult.tier.id,
        booking.quantity,
      );
      if (!reserved) {
        const currentTier = await repository.getTier(tierResult.event.id, tierResult.tier.id);
        if (!currentTier) {
          throw new DomainError(`Ticket tier "${tierResult.tier.id}" was not found.`, 'NOT_FOUND');
        }
        const message = currentTier.remaining === 0
          ? `The "${currentTier.name}" tier is sold out.`
          : `Only ${currentTier.remaining} ${currentTier.remaining === 1 ? 'ticket remains' : 'tickets remain'} in the "${currentTier.name}" tier.`;
        throw new DomainError(message, 'SOLD_OUT');
      }

      booking.createdAt = createdAt;
      booking.paidAt = null;
      booking.cancelledAt = null;
      booking.cancelReason = null;
      booking.refundCents = 0;
      try {
        await repository.saveBooking(booking);
      } catch (error) {
        await seats.freeSeats(booking.eventId, booking.tierId, booking.quantity);
        throw error;
      }
      return {
        ...booking,
        holdUntil: new Date(Date.parse(createdAt) + holdMinutes * MINUTE).toISOString(),
      };
    },

    async createForHeldSeats(entry, userId) {
      if (
        !entry ||
        typeof entry !== 'object' ||
        typeof entry.eventId !== 'string' ||
        typeof entry.tierId !== 'string' ||
        !Number.isSafeInteger(entry.quantity) ||
        entry.quantity < 1 ||
        entry.quantity > 10
      ) {
        throw new DomainError('Held booking details are invalid.', 'VALIDATION');
      }
      const tierResult = await repository.findTier(entry.tierId);
      if (!tierResult || tierResult.event.id !== entry.eventId) {
        throw new DomainError(`Ticket tier "${entry.tierId}" was not found.`, 'NOT_FOUND');
      }
      assertEventNotStarted(tierResult.event, asDate(clock()));
      if (typeof userId !== 'string' || userId.trim() === '') {
        throw new DomainError('Attendee id must be a non-empty string.', 'VALIDATION');
      }
      const totalCents = tierResult.tier.priceCents * entry.quantity;
      if (!Number.isSafeInteger(totalCents)) {
        throw new DomainError('Booking total exceeds the safe integer range.', 'VALIDATION');
      }

      const createdAt = asDate(clock()).toISOString();
      const booking = {
        id: newId(),
        reference: await uniqueReference(),
        eventId: entry.eventId,
        tierId: entry.tierId,
        attendeeName: userId,
        userId,
        quantity: entry.quantity,
        totalCents,
        status: 'pending',
        createdAt,
        paidAt: null,
        cancelledAt: null,
        cancelReason: null,
        refundCents: 0,
      };
      await repository.saveBooking(booking);
      return {
        ...booking,
        holdUntil: new Date(Date.parse(createdAt) + holdMinutes * MINUTE).toISOString(),
      };
    },

    async pay(reference, input, userId) {
      const booking = await repository.getBooking(reference);
      if (!booking) {
        throw new DomainError(`Booking "${reference}" was not found.`, 'NOT_FOUND');
      }
      requireBookingOwner(booking, userId);
      const event = await repository.getEvent(booking.eventId);
      if (!event) {
        throw new DomainError(`Event "${booking.eventId}" was not found.`, 'NOT_FOUND');
      }
      assertEventNotStarted(event, asDate(clock()));
      if (paymentsInProgress.has(reference)) {
        throw new DomainError('A payment is already in progress for this booking.', 'INVALID_TRANSITION');
      }
      if (booking.status === 'cancelled' && booking.cancelReason === 'expired') {
        throw bookingExpiredError();
      }
      const now = asDate(clock());
      if (booking.status === 'pending' && isPastHold(booking, now, holdMinutes)) {
        await expireBooking(booking, now);
        throw bookingExpiredError();
      }
      assertTransition(booking.status, 'paid');

      const paymentToken = input?.paymentToken;
      if (paymentToken !== 'tok_success' && paymentToken !== 'tok_declined') {
        throw new DomainError('paymentToken must be tok_success or tok_declined.', 'VALIDATION');
      }
      paymentsInProgress.add(reference);
      try {
        const result = await paymentGateway.charge({
          amountCents: booking.totalCents,
          decline: paymentToken === 'tok_declined',
        });
        if (!result.success) {
          throw new DomainError('The GatherPay demo test card was declined; no real charge was made.', 'PAYMENT_DECLINED');
        }

        const paidAt = asDate(clock()).toISOString();
        const transitioned = await repository.transitionBooking(reference, 'pending', {
          status: 'paid',
          paymentId: result.transactionId,
          paidAt,
        });
        if (!transitioned) {
          let refund;
          try {
            refund = await refundPayment({ ...booking, paymentId: result.transactionId }, booking.totalCents);
          } catch {
            throw new DomainError(
              'The charge could not be refunded after the booking changed.',
              'REFUND_FAILED',
            );
          }
          if (!refund?.success) {
            throw new DomainError(
              'The charge could not be refunded after the booking changed.',
              'REFUND_FAILED',
            );
          }
          const currentBooking = await repository.getBooking(reference);
          if (currentBooking?.cancelReason === 'expired') {
            throw bookingExpiredError();
          }
          throw new DomainError('Booking was cancelled', 'INVALID_STATE');
        }
        return withTicketCode(await repository.getBooking(reference));
      } finally {
        paymentsInProgress.delete(reference);
      }
    },

    async cancel(reference, userId) {
      const booking = await repository.getBooking(reference);
      if (!booking) {
        throw new DomainError(`Booking "${reference}" was not found.`, 'NOT_FOUND');
      }
      requireBookingOwner(booking, userId);

      if (booking.status === 'pending') {
        assertTransition(booking.status, 'cancelled');
        const cancelledAt = asDate(clock()).toISOString();
        const transitioned = await repository.transitionBooking(reference, 'pending', {
          status: 'cancelled',
          cancelledAt,
          cancelReason: 'cancelled_by_attendee',
        });
        if (!transitioned) {
          throw new DomainError('The booking was already changed.', 'INVALID_TRANSITION');
        }
        await seats.freeSeats(booking.eventId, booking.tierId, booking.quantity);
        return repository.getBooking(reference);
      }

      if (booking.status !== 'paid') {
        throw new DomainError('This booking cannot be cancelled.', 'INVALID_TRANSITION');
      }
      assertTransition(booking.status, 'cancelled');
      const event = await repository.getEvent(booking.eventId);
      if (!event) {
        throw new DomainError(`Event "${booking.eventId}" was not found.`, 'NOT_FOUND');
      }
      const now = asDate(clock());
      const refund = calculateRefund({
        amountCents: booking.totalCents,
        startsAt: event.date,
        now,
      });
      const finalStatus = refund.refundCents > 0 ? 'refunded' : 'cancelled';
      assertTransition(booking.status, finalStatus);
      const cancelledAt = now.toISOString();
      const transitioned = await repository.transitionBooking(reference, 'paid', {
        status: finalStatus,
        cancelledAt,
        cancelReason: 'cancelled_by_attendee',
        refundCents: refund.refundCents,
      });
      if (!transitioned) {
        throw new DomainError('The booking was already changed.', 'INVALID_TRANSITION');
      }

      if (refund.refundCents > 0) {
        let result;
        try {
          result = await refundPayment(booking, refund.refundCents);
        } catch {
          result = { success: false };
        }
        if (!result?.success) {
          await repository.transitionBooking(reference, finalStatus, {
            status: 'paid',
            cancelledAt: null,
            cancelReason: null,
            refundCents: 0,
          });
          throw new DomainError('The payment gateway could not refund this booking.', 'REFUND_FAILED');
        }
      }

      await seats.freeSeats(booking.eventId, booking.tierId, booking.quantity);
      return repository.getBooking(reference);
    },

    async previewCancel(reference, userId) {
      const booking = await repository.getBooking(reference);
      if (!booking) {
        throw new DomainError(`Booking "${reference}" was not found.`, 'NOT_FOUND');
      }
      requireBookingOwner(booking, userId);
      if (booking.status !== 'pending' && booking.status !== 'paid') {
        return {
          reference,
          status: booking.status,
          amountCents: booking.totalCents,
          percent: 0,
          refundCents: booking.refundCents ?? 0,
        };
      }
      if (booking.status === 'pending') {
        return {
          reference,
          status: booking.status,
          amountCents: booking.totalCents,
          percent: 0,
          refundCents: 0,
        };
      }
      const event = await repository.getEvent(booking.eventId);
      if (!event) {
        throw new DomainError(`Event "${booking.eventId}" was not found.`, 'NOT_FOUND');
      }
      const refund = calculateRefund({
        amountCents: booking.totalCents,
        startsAt: event.date,
        now: asDate(clock()),
      });
      return { reference, status: booking.status, ...refund };
    },

    async expireBooking(booking) {
      return expireBooking(booking);
    },

    async expireOldPendingBookings(now) {
      return expireOldPendingBookings(now === undefined ? undefined : asDate(now));
    },

    async getForUser(reference, userId) {
      const booking = await repository.getBooking(reference);
      if (!booking) {
        throw new DomainError(`Booking "${reference}" was not found.`, 'NOT_FOUND');
      }
      requireBookingOwner(booking, userId);
      return withTicketCode(booking);
    },

    async listForUser(userId) {
      const bookings = await repository.listBookingsForUser(userId);
      return bookings.map((booking) => withTicketCode(booking.status === 'pending' && booking.createdAt
        ? {
            ...booking,
            holdUntil: new Date(Date.parse(booking.createdAt) + holdMinutes * MINUTE).toISOString(),
          }
        : booking));
    },
  };
}
