import { mockEvents } from './mockData.js';

const bookings = new Map();
const CARD_TOKENS = new Map([
  ['4242424242424242', 'tok_success'],
  ['4000000000000002', 'tok_declined'],
]);

function apiError(message, code, status) {
  const error = new Error(message);
  error.code = code;
  error.status = status;
  return error;
}

function cloneEvent(event) {
  return {
    id: event.id,
    title: event.title,
    city: event.city,
    venue: event.venue,
    startsAt: event.startsAt,
    published: event.published,
    tiers: event.tiers.map((tier) => ({ ...tier })),
    cheapestPriceCents: event.tiers.length
      ? Math.min(...event.tiers.map((tier) => tier.priceCents))
      : null,
    availableSeats: event.tiers.reduce((sum, tier) => sum + tier.remaining, 0),
  };
}

function getCriteria(filters) {
  if (filters instanceof URLSearchParams) {
    return Object.fromEntries(filters.entries());
  }
  return filters ?? {};
}

function parseCents(value) {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return null;
  }
  const cents = Number(value);
  return Number.isSafeInteger(cents) ? cents : null;
}

function eventPrice(event) {
  return event.tiers.length
    ? Math.min(...event.tiers.map((tier) => tier.priceCents))
    : null;
}

export async function listEvents(filters = {}) {
  const criteria = getCriteria(filters);
  const query = String(criteria.q ?? '').trim().toLocaleLowerCase();
  const city = String(criteria.city ?? '').trim().toLocaleLowerCase();
  const hasMaxPrice = criteria.maxPriceCents !== undefined && criteria.maxPriceCents !== '';
  const maxPriceCents = hasMaxPrice ? parseCents(criteria.maxPriceCents) : null;
  if (hasMaxPrice && maxPriceCents === null) {
    throw apiError('maxPriceCents must be a non-negative whole number of cents.', 'VALIDATION', 400);
  }
  const onlyAvailable = criteria.onlyAvailable === true || criteria.onlyAvailable === 'true';
  const sortBy = criteria.sort ?? 'date';
  if (!['date', 'price', 'availability'].includes(sortBy)) {
    throw apiError(`Unknown event sort option "${sortBy}".`, 'VALIDATION', 400);
  }

  const events = mockEvents
    .filter((event) => event.published)
    .filter((event) => {
      if (query && !`${event.title} ${event.venue}`.toLocaleLowerCase().includes(query)) {
        return false;
      }
      if (city && event.city.toLocaleLowerCase() !== city) {
        return false;
      }
      if (hasMaxPrice) {
        const cheapest = eventPrice(event);
        if (cheapest === null || cheapest > maxPriceCents) {
          return false;
        }
      }
      return !onlyAvailable || event.tiers.some((tier) => tier.remaining > 0);
    })
    .map(cloneEvent);

  const sortedEvents = [...events].sort((left, right) => {
    let order = 0;
    if (sortBy === 'date') {
      order = Date.parse(left.startsAt) - Date.parse(right.startsAt);
    } else if (sortBy === 'price') {
      const leftPrice = left.cheapestPriceCents;
      const rightPrice = right.cheapestPriceCents;
      order = leftPrice === rightPrice
        ? 0
        : leftPrice === null
          ? 1
          : rightPrice === null
            ? -1
            : leftPrice - rightPrice;
    } else {
      order = right.availableSeats - left.availableSeats;
    }
    return order || left.title.localeCompare(right.title) || left.id.localeCompare(right.id);
  });
  return { events: sortedEvents };
}

export async function getEvent(id) {
  const event = mockEvents.find((item) => item.id === id && item.published);
  if (!event) {
    throw apiError(`Event "${id}" was not found.`, 'NOT_FOUND', 404);
  }
  return cloneEvent(event);
}

export async function createBooking({ tierId, quantity } = {}) {
  if (typeof tierId !== 'string' || tierId.trim() === '') {
    throw apiError('tierId must be a non-empty string.', 'VALIDATION', 400);
  }
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10) {
    throw apiError('Ticket quantity must be an integer from 1 to 10.', 'VALIDATION', 400);
  }
  const event = mockEvents.find(
    (item) => item.published && item.tiers.some((tier) => tier.id === tierId),
  );
  if (!event) {
    throw apiError(`Ticket tier "${tierId}" was not found.`, 'NOT_FOUND', 404);
  }
  const tier = event.tiers.find((item) => item.id === tierId);
  if (tier.remaining < quantity) {
    throw apiError(
      tier.remaining === 0
        ? `The "${tier.name}" tier is sold out.`
        : `Only ${tier.remaining} ${tier.remaining === 1 ? 'ticket remains' : 'tickets remain'} in the "${tier.name}" tier.`,
      'SOLD_OUT',
      409,
    );
  }

  tier.remaining -= quantity;
  tier.sold += quantity;
  const booking = {
    id: `booking-${globalThis.crypto.randomUUID()}`,
    reference: `GTH-${globalThis.crypto.randomUUID().slice(0, 8).toUpperCase()}`,
    eventId: event.id,
    tierId: tier.id,
    quantity,
    totalCents: tier.priceCents * quantity,
    status: 'pending',
    holdUntil: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
  };
  bookings.set(booking.reference, booking);
  return { ...booking };
}

export async function pay(reference, paymentToken) {
  const booking = bookings.get(reference);
  if (!booking) {
    throw apiError(`Booking "${reference}" was not found.`, 'NOT_FOUND', 404);
  }
  if (booking.status !== 'pending') {
    throw apiError('Only pending bookings can be paid.', 'VALIDATION', 400);
  }
  if (paymentToken !== 'tok_success' && paymentToken !== 'tok_declined') {
    throw apiError('Payment token is invalid.', 'VALIDATION', 400);
  }
  if (paymentToken === 'tok_declined') {
    throw apiError('The mock payment was declined. Please try another card.', 'PAYMENT_DECLINED', 402);
  }
  booking.status = 'paid';
  return { ...booking };
}

export function paymentTokenForCardNumber(cardNumber) {
  const normalizedNumber = String(cardNumber).replace(/\s/g, '');
  const token = CARD_TOKENS.get(normalizedNumber);
  if (!token) {
    throw apiError('Use one of the displayed mock card numbers.', 'VALIDATION', 400);
  }
  return token;
}
