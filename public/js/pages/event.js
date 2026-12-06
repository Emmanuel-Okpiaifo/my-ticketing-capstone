import {
  createBooking,
  getEvent,
  joinWaitlist,
  listMyBookings,
  pay,
} from '../api.js';
import { paymentTokenForCardNumber } from '../mockApi.js';
import { getSession } from '../session.js';
import { renderNav } from '../nav.js';
import { attachEventImageFallback, eventImageAlt, eventImageUrl } from '../eventImages.js';
import { el, formatCountdown, formatDate, formatMoney } from '../ui.js';

const loading = document.querySelector('#event-loading');
const errorMessage = document.querySelector('#event-error');
const content = document.querySelector('#event-content');
const title = document.querySelector('#event-title');
const meta = document.querySelector('#event-meta');
const venue = document.querySelector('#event-venue');
const description = document.querySelector('#event-description');
const art = document.querySelector('#event-art');
const availability = document.querySelector('#event-availability');
const startingPrice = document.querySelector('#event-starting-price');
const tierList = document.querySelector('#tier-list');
const bookingError = document.querySelector('#booking-error');
const bookingStatus = document.querySelector('#booking-status');
const checkout = document.querySelector('#checkout');
const bookingSummary = document.querySelector('#booking-summary');
const countdown = document.querySelector('#hold-countdown');
const holdMessage = document.querySelector('#hold-message');
const holdEnded = document.querySelector('#hold-ended');
const checkoutTitle = document.querySelector('#checkout-title');
const paymentForm = document.querySelector('#payment-form');
const paymentError = document.querySelector('#payment-error');
const paymentSuccess = document.querySelector('#payment-success');
const payButton = document.querySelector('#pay-button');

let activeBooking = null;
let countdownTimer = null;
let existingBookings = [];
let bookingLookupFailed = false;

renderNav();

function message(element, value) {
  element.textContent = value;
  element.hidden = false;
}

function clearMessage(element) {
  element.textContent = '';
  element.hidden = true;
}

function isActiveBooking(booking) {
  return ['paid', 'checked_in'].includes(booking.status) ||
    (booking.status === 'pending' && Date.parse(booking.holdUntil) > Date.now());
}

function renderTier(tier) {
  const soldOut = tier.remaining === 0;
  const quantityId = `quantity-${tier.id}`;
  const quantityInput = el('input', {
    id: quantityId,
    name: `quantity-${tier.id}`,
    type: 'number',
    min: '1',
    max: String(Math.min(10, tier.remaining)),
    value: '1',
    inputMode: 'numeric',
    disabled: soldOut,
    'aria-describedby': `${quantityId}-help`,
  });
  const decreaseButton = el('button', {
    className: 'quantity-stepper',
    type: 'button',
    disabled: soldOut,
    'aria-label': `Remove one ${tier.name} ticket`,
    on: {
      click: () => {
        quantityInput.value = String(Math.max(1, Number(quantityInput.value) - 1));
        quantityInput.dispatchEvent(new Event('input', { bubbles: true }));
      },
    },
  }, '−');
  const increaseButton = el('button', {
    className: 'quantity-stepper',
    type: 'button',
    disabled: soldOut,
    'aria-label': `Add one ${tier.name} ticket`,
    on: {
      click: () => {
        quantityInput.value = String(Math.min(Number(quantityInput.max), Number(quantityInput.value) + 1));
        quantityInput.dispatchEvent(new Event('input', { bubbles: true }));
      },
    },
  }, '+');
  let tierCard;
  const buyButton = el('button', {
    className: 'button button-primary tier-buy-button',
    type: 'button',
    disabled: soldOut,
    on: {
      click: () => {
        tierCard.classList.add('tier-card-selected');
        bookTier(tier, quantityInput, buyButton);
      },
    },
  }, soldOut ? 'Sold out' : 'Choose tickets');
  const remainingLabel = soldOut
    ? el('span', { className: 'sold-out-chip' }, 'Sold out')
    : el('span', { className: 'tier-remaining' },
        `${tier.remaining} ${tier.remaining === 1 ? 'seat' : 'seats'} left`);
  const session = getSession();
  const existingBooking = existingBookings.find((booking) =>
    booking.tierId === tier.id && isActiveBooking(booking)
  );
  const bookingStatus = existingBooking
    ? existingBooking.status === 'pending'
      ? 'You have a ticket hold for this tier.'
      : existingBooking.status === 'checked_in'
        ? 'You are already checked in for this tier.'
        : 'You already have a booking for this tier.'
    : null;
  const waitlistAction = soldOut && !existingBooking && !bookingLookupFailed
    ? session?.user.role === 'attendee'
      ? el('button', {
          className: 'button button-secondary',
          type: 'button',
          on: { click: (event) => joinTierWaitlist(tier, event.currentTarget) },
        }, 'Join waitlist')
      : el('a', {
          className: 'inline-link',
          href: `/login.html?next=${encodeURIComponent(`${window.location.pathname}${window.location.search}`)}`,
        }, 'Log in to join waitlist')
    : null;

  tierCard = el('article', {
    className: `tier-card${soldOut ? ' tier-card-sold-out' : ''}`,
    on: {
      focusin: () => tierCard.classList.add('tier-card-selected'),
      click: (event) => {
        if (!event.target.closest('button, input, a')) {
          tierCard.classList.add('tier-card-selected');
        }
      },
    },
  }, [
    el('div', { className: 'tier-info' }, [
      el('h3', { className: 'tier-name' }, tier.name),
      el('p', { className: 'tier-price' }, formatMoney(tier.priceCents)),
      el('p', { id: `${quantityId}-help`, className: 'tier-help' },
        soldOut
          ? bookingStatus ?? 'This ticket type is no longer available.'
          : `Up to ${Math.min(10, tier.remaining)} ${tier.remaining === 1 ? 'ticket' : 'tickets'} per booking.`),
    ]),
    el('div', { className: 'tier-actions' }, [
      remainingLabel,
      el('div', { className: 'quantity-control' }, [
        el('label', { for: quantityId, className: 'visually-hidden' }, `Quantity for ${tier.name}`),
        decreaseButton,
        quantityInput,
        increaseButton,
      ]),
      buyButton,
      waitlistAction,
    ]),
  ]);
  return tierCard;
}

async function joinTierWaitlist(tier, button) {
  clearMessage(bookingError);
  clearMessage(bookingStatus);
  if (getSession()?.user.role !== 'attendee') {
    showLoginRequired('Log in with an attendee account to join the waitlist.', 'Log in to join waitlist');
    return;
  }

  button.disabled = true;
  button.textContent = 'Joining…';
  try {
    const entry = await joinWaitlist({ tierId: tier.id, quantity: 1 });
    message(bookingStatus, `You are number ${entry.position} in line.`);
  } catch (error) {
    message(bookingError, error.message || 'You could not be added to the waitlist.');
  } finally {
    button.disabled = false;
    button.textContent = 'Join waitlist';
  }
}

function showLoginRequired(text = 'Log in with an attendee account to book.', linkText = 'Log in to book') {
  const next = `${window.location.pathname}${window.location.search}`;
  const link = el('a', {
    className: 'inline-link',
    href: `/login.html?next=${encodeURIComponent(next)}`,
  }, linkText);
  bookingStatus.replaceChildren(
    document.createTextNode(`${text} `),
    link,
  );
  bookingStatus.hidden = false;
}

async function bookTier(tier, quantityInput, button) {
  clearMessage(bookingError);
  clearMessage(bookingStatus);
  if (getSession()?.user.role !== 'attendee') {
    showLoginRequired();
    return;
  }
  const quantity = Number(quantityInput.value);
  if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 10 || quantity > tier.remaining) {
    const maximum = Math.min(10, tier.remaining);
    message(
      bookingError,
      `Choose between 1 and ${maximum} ${maximum === 1 ? 'ticket' : 'tickets'}.`,
    );
    quantityInput.focus();
    return;
  }

  button.disabled = true;
  button.textContent = 'Holding your seats…';
  try {
    activeBooking = await createBooking({ tierId: tier.id, quantity });
    existingBookings.push(activeBooking);
    message(bookingStatus, 'Your seats are held. Complete checkout before the timer ends.');
    bookingSummary.textContent =
      `${quantity} × ${tier.name} · ${formatMoney(activeBooking.totalCents)} total`;
    checkout.hidden = false;
    paymentSuccess.hidden = true;
    paymentError.hidden = true;
    paymentForm.hidden = false;
    checkout.scrollIntoView({ behavior: 'smooth', block: 'start' });
    if (activeBooking.holdUntil) {
      checkoutTitle.textContent = 'Your seats are on hold.';
      holdMessage.replaceChildren('Hold expires in ', countdown);
      startCountdown(activeBooking.holdUntil);
    } else {
      checkoutTitle.textContent = 'Confirm your seats.';
      holdMessage.textContent = 'Pay now to confirm your seats.';
      clearMessage(holdEnded);
    }
    const refreshedEvent = await getEvent(eventId);
    renderEvent(refreshedEvent);
    clearMessage(bookingStatus);
    checkout.hidden = false;
  } catch (error) {
    message(bookingError, error.message || 'We could not hold those tickets.');
  } finally {
    button.disabled = tier.remaining === 0;
    button.textContent = tier.remaining === 0 ? 'Sold out' : 'Choose tickets';
  }
}

function startCountdown(holdUntil) {
  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
  }
  const update = () => {
    countdown.textContent = formatCountdown(holdUntil);
    if (Date.parse(holdUntil) <= Date.now()) {
      clearInterval(countdownTimer);
      countdownTimer = null;
      message(holdEnded, 'Your ticket hold has ended. Please choose your tickets again.');
      paymentForm.hidden = true;
    }
  };
  clearMessage(holdEnded);
  update();
  if (Date.parse(holdUntil) > Date.now()) {
    countdownTimer = setInterval(update, 1000);
  }
}

function renderEvent(event) {
  document.title = `${event.title} — Gather`;
  title.textContent = event.title;
  meta.textContent = `${formatDate(event.startsAt)}  ·  ${event.city}`;
  venue.textContent = event.venue;
  description.textContent = `Join the ${event.city} community at ${event.venue} for a live experience worth showing up for.`;
  const image = el('img', {
    src: eventImageUrl(event, 1600),
    alt: eventImageAlt(event),
    loading: 'lazy',
    width: 1600,
    height: 900,
  });
  attachEventImageFallback(image, event);
  art.replaceChildren(image);
  availability.textContent = event.availableSeats > 0
    ? `${event.availableSeats} ${event.availableSeats === 1 ? 'seat' : 'seats'} still available`
    : 'All tickets are sold out';
  const prices = event.tiers.map((tier) => tier.priceCents);
  startingPrice.textContent = prices.length
    ? `From ${formatMoney(Math.min(...prices))}`
    : 'Tickets unavailable';
  tierList.replaceChildren(...event.tiers.map(renderTier));
}

async function loadEvent() {
  loading.hidden = false;
  content.hidden = true;
  clearMessage(errorMessage);
  try {
    const event = await getEvent(eventId);
    const session = getSession();
    existingBookings = [];
    bookingLookupFailed = false;
    if (session?.user.role === 'attendee') {
      try {
        const { bookings } = await listMyBookings();
        existingBookings = bookings.filter((booking) => booking.eventId === event.id);
      } catch {
        bookingLookupFailed = true;
        message(bookingError, 'Your existing bookings could not be checked. The waitlist is unavailable.');
      }
    }
    renderEvent(event);
    loading.hidden = true;
    content.hidden = false;
  } catch (error) {
    loading.hidden = true;
    message(errorMessage, error.message || 'This event could not be loaded.');
  }
}

paymentForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  clearMessage(paymentError);
  clearMessage(paymentSuccess);
  if (!activeBooking) {
    message(paymentError, 'Choose a ticket before paying.');
    return;
  }
  if (activeBooking.holdUntil && Date.parse(activeBooking.holdUntil) <= Date.now()) {
    message(holdEnded, 'Your ticket hold has ended. Please choose your tickets again.');
    paymentForm.hidden = true;
    return;
  }

  let token;
  try {
    token = paymentTokenForCardNumber(document.querySelector('#card-number').value);
  } catch (error) {
    message(paymentError, error.message);
    return;
  }

  payButton.disabled = true;
  payButton.textContent = 'Processing payment…';
  try {
    const booking = await pay(activeBooking.reference, token);
    existingBookings = existingBookings.map((existing) =>
      existing.reference === booking.reference ? booking : existing
    );
    paymentSuccess.replaceChildren(
      document.createTextNode(`Payment complete. Your booking reference is ${booking.reference}. `),
      el('a', { href: '/tickets.html' }, 'View my tickets'),
    );
    paymentSuccess.hidden = false;
    paymentForm.hidden = true;
    if (countdownTimer !== null) {
      clearInterval(countdownTimer);
      countdownTimer = null;
    }
    countdown.textContent = 'Paid';
  } catch (error) {
    message(paymentError, error.message || 'Payment could not be completed. Try again.');
  } finally {
    payButton.disabled = false;
    payButton.replaceChildren(
      document.createTextNode('Pay securely '),
      el('span', { 'aria-hidden': 'true' }, '↗'),
    );
  }
});

const eventId = new URLSearchParams(window.location.search).get('id');
if (!eventId) {
  loading.hidden = true;
  message(errorMessage, 'No event was selected. Return to the event list to choose one.');
} else {
  loadEvent();
}
