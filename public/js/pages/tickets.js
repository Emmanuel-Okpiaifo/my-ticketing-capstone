import { cancelBooking, listMyBookings, pay } from '../api.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';
import { el, formatDate, formatMoney } from '../ui.js';
import { paymentTokenForCardNumber } from '../mockApi.js';

const loading = document.querySelector('#tickets-loading');
const errorMessage = document.querySelector('#tickets-error');
const loginPrompt = document.querySelector('#tickets-login');
const content = document.querySelector('#tickets-content');
const bookingList = document.querySelector('#booking-list');

renderNav();

function displayError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function bookingCard(booking) {
  const event = booking.event ?? {};
  const card = el('article', { className: 'booking-card' }, [
    el('div', { className: 'booking-heading' }, [
      el('div', {}, [
        el('p', { className: 'eyebrow' }, 'YOUR BOOKING'),
        el('h2', { className: 'panel-title' }, event.title ?? 'Event'),
        el('p', { className: 'booking-event-meta' }, [
          `${event.city ?? ''}${event.city && event.venue ? ' · ' : ''}${event.venue ?? ''}`,
          event.startsAt ? ` · ${formatDate(event.startsAt)}` : '',
        ]),
      ]),
      el('span', { className: `booking-status booking-status-${booking.status}` }, booking.status),
    ]),
    el('dl', { className: 'booking-details' }, [
      el('div', {}, [el('dt', {}, 'Ticket'), el('dd', {}, booking.tierName ?? 'Ticket')]),
      el('div', {}, [el('dt', {}, 'Quantity'), el('dd', {}, String(booking.quantity))]),
      el('div', {}, [el('dt', {}, 'Total'), el('dd', {}, formatMoney(booking.totalCents))]),
      el('div', {}, [el('dt', {}, 'Reference'), el('dd', { className: 'booking-reference' }, booking.reference)]),
    ]),
  ]);

  if (booking.status === 'pending') {
    const actionError = el('p', {
      className: 'status-message error-message',
      role: 'alert',
      hidden: true,
    });
    const cardholderId = `booking-cardholder-${booking.id}`;
    const cardNumber = el('input', {
      id: `booking-card-${booking.id}`,
      name: 'cardNumber',
      type: 'text',
      inputMode: 'numeric',
      autoComplete: 'cc-number',
      pattern: '[0-9 ]{16,23}',
      placeholder: '4242 4242 4242 4242',
      required: true,
    });
    const paymentForm = el('form', {
      className: 'ticket-payment-form',
      on: {
        submit: async (event) => {
          event.preventDefault();
          actionError.hidden = true;
          let paymentToken;
          try {
            paymentToken = paymentTokenForCardNumber(cardNumber.value);
          } catch (error) {
            actionError.textContent = error.message;
            actionError.hidden = false;
            return;
          }
          const button = paymentForm.querySelector('button[type="submit"]');
          button.disabled = true;
          button.textContent = 'Processing…';
          try {
            await pay(booking.reference, paymentToken);
            await loadBookings();
          } catch (error) {
            actionError.textContent = error.message || 'Payment could not be completed. Try again.';
            actionError.hidden = false;
          } finally {
            button.disabled = false;
            button.textContent = 'Pay now';
          }
        },
      },
    }, [
      el('div', { className: 'filter-field' }, [
        el('label', { for: cardholderId }, 'Name on card'),
        el('input', {
          id: cardholderId,
          name: 'cardholder',
          type: 'text',
          autoComplete: 'cc-name',
          required: true,
        }),
      ]),
      el('div', { className: 'filter-field' }, [
        el('label', { for: `booking-card-${booking.id}` }, 'Mock card number'),
        cardNumber,
        el('span', { className: 'field-hint' }, 'Success: 4242 4242 4242 4242 · Decline: 4000 0000 0000 0002'),
      ]),
      actionError,
      el('button', { className: 'button button-primary', type: 'submit' }, 'Pay now'),
    ]);
    const cancelButton = el('button', {
      className: 'button button-secondary',
      type: 'button',
      on: {
        click: async () => {
          actionError.hidden = true;
          cancelButton.disabled = true;
          try {
            await cancelBooking(booking.reference);
            await loadBookings();
          } catch (error) {
            actionError.textContent = error.message || 'The booking could not be cancelled.';
            actionError.hidden = false;
            cancelButton.disabled = false;
          }
        },
      },
    }, 'Cancel booking');
    card.append(
      el('p', { className: 'ticket-payment-note' }, 'Pay now to confirm your seats.'),
      paymentForm,
      cancelButton,
    );
  }

  return card;
}

async function loadBookings() {
  loading.hidden = false;
  errorMessage.hidden = true;
  try {
    const { bookings } = await listMyBookings();
    bookingList.replaceChildren();
    if (bookings.length === 0) {
      bookingList.append(el('div', { className: 'empty-state' }, [
        el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '✳'),
        el('h2', {}, 'No tickets just yet.'),
        el('p', {}, 'Explore events and find your next good time.'),
        el('a', { className: 'button button-primary', href: '/' }, 'Browse events'),
      ]));
    } else {
      bookingList.replaceChildren(...bookings.map(bookingCard));
    }
    content.hidden = false;
  } catch (error) {
    displayError(error.message || 'Your bookings could not be loaded.');
  } finally {
    loading.hidden = true;
  }
}

const session = getSession();
if (session?.user.role !== 'attendee') {
  loading.hidden = true;
  loginPrompt.hidden = false;
} else {
  loadBookings();
}
