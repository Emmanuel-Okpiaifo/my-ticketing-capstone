import {
  acceptOffer,
  cancelBooking,
  listMyBookings,
  listMyWaitlist,
  pay,
  refundPreview,
} from '../api.js';
import { drawQr } from '../qr.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';
import { animateEntrance, el, formatCountdown, formatDate, formatMoney, showToast } from '../ui.js';
import { paymentTokenForCardNumber } from '../paymentTestCards.js';
import { attachSavedDemoCardPicker, numberForSavedDemoCard, saveDemoCardToken } from '../savedDemoCards.js';

const loading = document.querySelector('#tickets-loading');
const errorMessage = document.querySelector('#tickets-error');
const loginPrompt = document.querySelector('#tickets-login');
const content = document.querySelector('#tickets-content');
const bookingList = document.querySelector('#booking-list');
const waitlistLoading = document.querySelector('#waitlist-loading');
const waitlistError = document.querySelector('#waitlist-error');
const waitlistList = document.querySelector('#waitlist-list');
const cancelDialog = document.querySelector('#cancel-dialog');
const cancelConfirmation = document.querySelector('#cancel-confirmation');
const cancelDialogError = document.querySelector('#cancel-dialog-error');
const confirmCancelButton = document.querySelector('#confirm-cancel');
const keepTicketButton = document.querySelector('#keep-ticket');

let countdownTimer = null;
let currentBookings = [];
let currentWaitlistEntries = null;
let cancelReference = null;
let sessionExpired = false;

renderNav();

function showExpiredSession() {
  sessionExpired = true;
  content.hidden = true;
  loginPrompt.querySelector('p').textContent = 'Your session has expired. Please log in again.';
  loginPrompt.hidden = false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('gather:session-expired', showExpiredSession);
}

function showError(element, message) {
  element.textContent = message;
  element.hidden = false;
  showToast(message, 'error');
}

function clearError(element) {
  element.textContent = '';
  element.hidden = true;
}

function updateCountdowns() {
  let hasActiveCountdown = false;
  const now = Date.now();

  for (const countdown of document.querySelectorAll('[data-countdown-until]')) {
    const endTime = Date.parse(countdown.dataset.countdownUntil);
    if (!Number.isFinite(endTime)) {
      continue;
    }

    const expired = now >= endTime;
    countdown.textContent = formatCountdown(endTime, now);
    if (countdown.dataset.countdownKind === 'offer') {
      const button = document.getElementById(`accept-offer-${countdown.dataset.countdownId}`);
      if (button) button.disabled = expired;
    } else if (countdown.dataset.countdownKind === 'hold' && expired) {
      const button = document.getElementById(`pay-booking-${countdown.dataset.countdownId}`);
      if (button) {
        button.disabled = true;
        button.textContent = 'Hold expired';
      }
    }
    if (!expired) hasActiveCountdown = true;
  }

  if (countdownTimer !== null) {
    clearInterval(countdownTimer);
    countdownTimer = null;
  }
  if (hasActiveCountdown) {
    countdownTimer = setInterval(updateCountdowns, 1000);
  }
}

function createPaymentDialogs(booking) {
  const processingDialog = el('dialog', {
    className: 'payment-dialog payment-processing',
    'aria-label': 'GatherPay demo payment processing',
  }, [
    el('span', { className: 'payment-spinner', 'aria-hidden': 'true' }),
    el('h2', {}, 'Processing with GatherPay'),
    el('p', {}, 'This demo uses test cards only. No real charge is being made.'),
  ]);
  const resultTitleId = `ticket-payment-result-title-${booking.id}`;
  const resultMessageId = `ticket-payment-result-message-${booking.id}`;
  const resultIcon = el('span', { className: 'payment-result-icon', 'aria-hidden': 'true' });
  const resultTitle = el('h2', { id: resultTitleId });
  const resultMessage = el('p', { id: resultMessageId });
  const resultDialog = el('dialog', {
    className: 'payment-dialog payment-result-dialog',
    'aria-labelledby': resultTitleId,
    'aria-describedby': resultMessageId,
  }, [
    resultIcon,
    resultTitle,
    resultMessage,
    el('a', { className: 'button button-primary', href: '/tickets.html#booking-list' }, 'View my tickets'),
    el('button', {
      className: 'button button-secondary',
      type: 'button',
      on: { click: () => resultDialog.close() },
    }, 'Close'),
  ]);

  resultDialog.addEventListener('close', () => {
    processingDialog.remove();
    resultDialog.remove();
  }, { once: true });
  document.body.append(processingDialog, resultDialog);

  return {
    start() {
      processingDialog.showModal();
    },
    finish(success, message) {
      if (processingDialog.open) processingDialog.close();
      resultDialog.classList.add(success ? 'payment-result-success' : 'payment-result-declined');
      resultIcon.textContent = success ? '✓' : '!';
      resultTitle.textContent = success ? 'Payment approved' : 'Payment not approved';
      resultMessage.textContent = message;
      resultDialog.showModal();
    },
    dismiss() {
      if (processingDialog.open) processingDialog.close();
      if (resultDialog.open) resultDialog.close();
      else {
        processingDialog.remove();
        resultDialog.remove();
      }
    },
  };
}

function bookingCard(booking) {
  const event = booking.event ?? {};
  const details = [
    el('div', {}, [el('dt', {}, 'Ticket'), el('dd', {}, booking.tierName ?? 'Ticket')]),
    el('div', {}, [el('dt', {}, 'Quantity'), el('dd', {}, String(booking.quantity))]),
    el('div', {}, [el('dt', {}, 'Total'), el('dd', {}, formatMoney(booking.totalCents))]),
    el('div', {}, [el('dt', {}, 'Reference'), el('dd', { className: 'booking-reference' }, booking.reference)]),
  ];
  if (booking.status === 'paid' || booking.status === 'checked_in') {
    details.push(el('div', {}, [
      el('dt', {}, 'Admission'),
      el('dd', { className: 'ticket-admission' },
        `Admits ${booking.quantity} ${booking.quantity === 1 ? 'person' : 'people'}`),
    ]));
  }
  if (booking.status === 'refunded') {
    details.push(el('div', {}, [
      el('dt', {}, 'Refunded'),
      el('dd', {}, formatMoney(booking.refundCents)),
    ]));
  }
  if ((booking.status === 'paid' || booking.status === 'checked_in') && booking.ticketCode) {
    const canvas = el('canvas', {
      className: 'ticket-qr',
      'aria-label': `QR code for ticket ${booking.reference}`,
      role: 'img',
    });
    drawQr(canvas, booking.ticketCode);
    const codeId = `code-${booking.id}`;
    const codeInput = el('input', {
      id: codeId,
      className: 'ticket-code-input',
      type: 'text',
      readOnly: true,
      value: booking.ticketCode,
    });
    const copyStatus = el('small', { role: 'status' });
    const copyButton = el('button', {
      className: 'button button-secondary',
      type: 'button',
      on: {
        click: async () => {
          if (navigator.clipboard?.writeText) {
            try {
              await navigator.clipboard.writeText(booking.ticketCode);
            } catch {
              codeInput.select();
            }
          } else {
            codeInput.select();
          }
          copyStatus.textContent = 'Copied';
          setTimeout(() => {
            copyStatus.textContent = '';
          }, 2000);
        },
      },
    }, 'Copy code');
    details.push(el('div', { className: 'ticket-code-detail' }, [
      el('dt', {}, 'Entry code'),
      el('dd', {}, [
        canvas,
        el('label', { for: codeId }, 'Ticket code'),
        codeInput,
        copyButton,
        copyStatus,
      ]),
    ]));
  }

  const statusText = booking.status === 'checked_in'
    ? 'Checked in'
    : booking.status === 'paid'
      ? 'PAID · VALID'
      : booking.status;
  if (booking.status === 'checked_in' && booking.checkedInAt) {
    details.push(el('div', {}, [
      el('dt', {}, 'Checked in'),
      el('dd', {}, `Checked in ${formatDate(booking.checkedInAt)}`),
    ]));
  }

  const card = el('article', { className: `booking-card booking-card-${booking.status}` }, [
    el('div', { className: 'booking-heading' }, [
      el('div', {}, [
        el('p', { className: 'eyebrow' }, 'YOUR BOOKING'),
        el('h2', { className: 'panel-title' }, event.title ?? 'Event'),
        el('p', { className: 'booking-event-meta' }, [
          `${event.city ?? ''}${event.city && event.venue ? ' · ' : ''}${event.venue ?? ''}`,
          event.startsAt ? ` · ${formatDate(event.startsAt)}` : '',
        ]),
      ]),
      el('span', { className: `booking-status booking-status-${booking.status}` }, statusText),
    ]),
    el('dl', { className: 'booking-details' }, details),
  ]);

  if (booking.status !== 'pending' && booking.status !== 'paid') {
    return card;
  }

  const actionError = el('p', {
    className: 'status-message error-message',
    role: 'alert',
    hidden: true,
  });
  const actions = [];

  if (booking.status === 'pending') {
    const cardholderId = `booking-cardholder-${booking.id}`;
    const cardNumberId = `booking-card-${booking.id}`;
    const saveCardId = `save-demo-card-${booking.id}`;
    const cardholder = el('input', {
      id: cardholderId,
      name: 'cardholder',
      type: 'text',
      autoComplete: 'cc-name',
      required: true,
    });
    const cardNumber = el('input', {
      id: cardNumberId,
      name: 'cardNumber',
      type: 'text',
      inputMode: 'numeric',
      autoComplete: 'off',
      pattern: '[0-9 ]{16,23}',
      maxLength: 19,
      placeholder: '4242 4242 4242 4242',
      required: true,
    });
    const savedCards = el('div', {
      className: 'saved-demo-cards',
      role: 'region',
      'aria-label': 'Saved GatherPay demo cards',
      hidden: true,
    });
    const saveCardCheckbox = el('input', {
      id: saveCardId,
      name: 'saveDemoCard',
      type: 'checkbox',
    });
    const saveCardStatus = el('p', {
      className: 'field-hint',
      role: 'status',
      hidden: true,
    });
    const payButton = el('button', {
      id: `pay-booking-${booking.id}`,
      className: 'button button-primary',
      type: 'submit',
    }, `Pay ${formatMoney(booking.totalCents)} with GatherPay`);
    const cardFields = el('div', { className: 'payment-card-fields' }, [
      el('div', { className: 'filter-field' }, [
        el('label', { for: cardholderId }, 'Name on card'),
        cardholder,
      ]),
      el('div', { className: 'filter-field' }, [
        el('label', { for: cardNumberId }, 'GatherPay test card number'),
        cardNumber,
        el('span', { className: 'field-hint' }, 'Approved: 4242 4242 4242 4242 · Declined: 4000 0000 0000 0002'),
      ]),
      savedCards,
    ]);
    attachSavedDemoCardPicker(
      cardFields,
      savedCards,
      [cardholder, cardNumber],
      (savedCard) => {
        const number = numberForSavedDemoCard(savedCard.token);
        if (!number) {
          throw new Error('That saved GatherPay test card is unavailable.');
        }
        cardNumber.value = number.replace(/(\d{4})(?=\d)/g, '$1 ');
      },
    );
    cardNumber.addEventListener('input', () => {
      cardNumber.value = cardNumber.value.replace(/\D/g, '').slice(0, 16)
        .replace(/(\d{4})(?=\d)/g, '$1 ');
    });
    const paymentForm = el('form', {
      className: 'ticket-payment-form',
      on: {
        submit: async (event) => {
          event.preventDefault();
          clearError(actionError);
          let paymentToken;
          try {
            paymentToken = paymentTokenForCardNumber(cardNumber.value);
          } catch (error) {
            showError(actionError, error.message);
            return;
          }
          if (saveCardCheckbox.checked) {
            try {
              saveDemoCardToken(paymentToken);
              saveCardStatus.textContent = 'Saved this GatherPay test card on this device. Raw card details are not stored.';
              saveCardStatus.hidden = false;
            } catch (error) {
              saveCardCheckbox.checked = false;
              saveCardStatus.textContent = error.message || 'The test card could not be saved.';
              saveCardStatus.hidden = false;
            }
          } else {
            saveCardStatus.textContent = '';
            saveCardStatus.hidden = true;
          }
          payButton.disabled = true;
          payButton.textContent = 'Processing with GatherPay…';
          savedCards.hidden = true;
          const dialogs = createPaymentDialogs(booking);
          dialogs.start();
          try {
            const paymentRequest = pay(booking.reference, paymentToken)
              .then((paidBooking) => ({ booking: paidBooking }), (error) => ({ error }));
            await new Promise((resolve) => setTimeout(resolve, 700));
            const result = await paymentRequest;
            if (result.error) {
              throw result.error;
            }
            dialogs.finish(true, 'Your GatherPay demo test payment was approved. No real charge was made.');
            showToast('GatherPay demo payment approved. No real charge was made.');
            await loadBookings();
          } catch (error) {
            if (error.code === 'UNAUTHENTICATED') {
              dialogs.dismiss();
              showExpiredSession();
              return;
            }
            const resultMessage = error.code === 'PAYMENT_DECLINED'
              ? 'The GatherPay decline test card was declined. No real charge was made.'
              : `GatherPay demo checkout could not complete this test payment. ${error.message || 'Please try again.'}`;
            dialogs.finish(false, resultMessage);
            showError(actionError, resultMessage);
          } finally {
            payButton.disabled = false;
            payButton.textContent = `Pay ${formatMoney(booking.totalCents)} with GatherPay`;
          }
        },
      },
    }, [
      el('div', { className: 'payment-heading' }, [
        el('h3', {}, 'GatherPay checkout'),
        el('span', { className: 'mock-badge' }, 'TEST MODE · NO CHARGE'),
      ]),
      el('p', { className: 'payment-note' }, 'Use a GatherPay test card only. No real charge is made and raw card details are never saved.'),
      cardFields,
      el('label', { className: 'save-demo-card', for: saveCardId }, [
        saveCardCheckbox,
        el('span', {}, 'Save this test card on this device'),
      ]),
      el('p', { className: 'demo-card-privacy-note' }, 'Only the test token and last four digits are saved. No card number or security code is stored.'),
      saveCardStatus,
      actionError,
      payButton,
    ]);
    actions.push(paymentForm);

    if (booking.holdUntil) {
      actions.push(el('p', { className: 'ticket-payment-note' }, [
        'Seats held for ',
        el('strong', {
          dataset: {
            countdownUntil: booking.holdUntil,
            countdownKind: 'hold',
            countdownId: booking.id,
          },
          'aria-live': 'polite',
        }, formatCountdown(booking.holdUntil)),
      ]));
    } else {
      actions.push(el('p', { className: 'ticket-payment-note' }, 'Pay with GatherPay demo test cards to confirm your seats. No real charge is made.'));
    }
  }

  const cancelButton = el('button', {
    className: 'button button-secondary',
    type: 'button',
    on: {
      click: async () => {
        clearError(actionError);
        cancelButton.disabled = true;
        try {
          const preview = await refundPreview(booking.reference);
          cancelReference = booking.reference;
          cancelConfirmation.textContent =
            `You will get back ${formatMoney(preview.refundCents)} ` +
            `(${preview.percent}% of ${formatMoney(preview.amountCents)}).`;
          clearError(cancelDialogError);
          cancelDialog.showModal();
        } catch (error) {
          if (error.code === 'UNAUTHENTICATED') {
            showExpiredSession();
            return;
          }
          showError(actionError, error.message || 'The booking could not be cancelled.');
        } finally {
          cancelButton.disabled = false;
        }
      },
    },
  }, 'Cancel booking');
  actions.push(cancelButton);
  card.append(
    ...actions,
    actionError,
  );
  return card;
}

function waitlistCard(entry) {
  const event = entry.event ?? {};
  const acceptedBooking = entry.status === 'accepted' && currentBookings.some((booking) =>
    booking.eventId === entry.eventId &&
    booking.tierId === entry.tierId &&
    ['paid', 'checked_in'].includes(booking.status)
  );
  const statusText = acceptedBooking ? 'Booked' : entry.status;
  const card = el('article', { className: 'waitlist-entry' }, [
    el('div', { className: 'booking-heading' }, [
      el('div', {}, [
        el('p', { className: 'eyebrow' }, 'WAITLIST'),
        el('h3', { className: 'panel-title' }, event.title ?? 'Event'),
        el('p', { className: 'booking-event-meta' }, [
          entry.tierName ?? 'Ticket',
          event.city ? ` · ${event.city}` : '',
          event.venue ? ` · ${event.venue}` : '',
        ]),
      ]),
      el('span', {
        className: `booking-status booking-status-${acceptedBooking ? 'booked' : entry.status}`,
      }, statusText),
    ]),
  ]);

  if (entry.status === 'waiting') {
    card.append(el('p', { className: 'waitlist-position' },
      `You are number ${entry.position ?? '—'} in line.`));
  } else if (entry.status === 'offered') {
    const expired = !Number.isFinite(Date.parse(entry.offerExpiresAt)) ||
      Date.now() >= Date.parse(entry.offerExpiresAt);
    const countdown = el('strong', {
      dataset: {
        countdownUntil: entry.offerExpiresAt,
        countdownKind: 'offer',
        countdownId: entry.id,
      },
      'aria-live': 'polite',
    }, formatCountdown(entry.offerExpiresAt));
    const acceptButton = el('button', {
      id: `accept-offer-${entry.id}`,
      className: 'button button-primary',
      type: 'button',
      disabled: expired,
      on: {
        click: async () => {
          clearError(waitlistError);
          acceptButton.disabled = true;
          try {
            await acceptOffer(entry.id);
            showToast('Waitlist offer accepted. Your booking is ready to pay.');
            await loadBookings();
            await loadWaitlist();
          } catch (requestError) {
            if (requestError.code === 'UNAUTHENTICATED') {
              showExpiredSession();
              return;
            }
            const message = requestError.message || 'This offer could not be accepted.';
            await loadWaitlist();
            showError(waitlistError, message);
          }
        },
      },
    }, 'Accept offer');
    card.append(
      el('p', { className: 'waitlist-offer-countdown' }, ['Offer expires in ', countdown]),
      acceptButton,
    );
  } else if (entry.status === 'expired') {
    card.append(el('p', { className: 'waitlist-position' }, 'This offer has expired.'));
  }

  return card;
}

async function loadBookings() {
  loading.hidden = false;
  clearError(errorMessage);
  try {
    const { bookings } = await listMyBookings();
    if (sessionExpired) {
      return;
    }
    currentBookings = bookings;
    if (currentWaitlistEntries !== null) {
      waitlistList.replaceChildren(...currentWaitlistEntries.map(waitlistCard));
    }
    if (bookings.length === 0) {
      bookingList.replaceChildren(el('div', { className: 'empty-state' }, [
        el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '✳'),
        el('h2', {}, 'No tickets just yet.'),
        el('p', {}, 'Explore events and find your next good time.'),
        el('a', { className: 'button button-primary', href: '/' }, 'Browse events'),
      ]));
    } else {
      bookingList.replaceChildren(...bookings.map(bookingCard));
    }
    if (!sessionExpired) {
      content.hidden = false;
    }
    animateEntrance(bookingList);
    updateCountdowns();
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      showExpiredSession();
    } else {
      showError(errorMessage, error.message || 'Your bookings could not be loaded.');
    }
  } finally {
    loading.hidden = true;
  }
}

async function loadWaitlist() {
  waitlistLoading.hidden = false;
  clearError(waitlistError);
  try {
    const { entries } = await listMyWaitlist();
    if (sessionExpired) {
      return;
    }
    currentWaitlistEntries = entries;
    if (entries.length === 0) {
      waitlistList.replaceChildren(el('div', { className: 'empty-state' }, [
        el('p', {}, 'You are not on any event waitlists.'),
      ]));
    } else {
      waitlistList.replaceChildren(...entries.map(waitlistCard));
    }
    animateEntrance(waitlistList);
    updateCountdowns();
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      showExpiredSession();
    } else {
      showError(waitlistError, error.message || 'Your waitlists could not be loaded.');
    }
  } finally {
    waitlistLoading.hidden = true;
  }
}

confirmCancelButton.addEventListener('click', async () => {
  if (!cancelReference) return;
  confirmCancelButton.disabled = true;
  clearError(cancelDialogError);
  try {
    await cancelBooking(cancelReference);
    cancelDialog.close();
    showToast('Booking cancelled.');
    await loadBookings();
    await loadWaitlist();
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      cancelDialog.close();
      showExpiredSession();
    } else {
      showError(cancelDialogError, error.message || 'The booking could not be cancelled.');
    }
  } finally {
    confirmCancelButton.disabled = false;
  }
});

keepTicketButton.addEventListener('click', () => cancelDialog.close());
cancelDialog.addEventListener('close', () => {
  cancelReference = null;
});

if (getSession()?.user.role !== 'attendee') {
  loading.hidden = true;
  loginPrompt.hidden = false;
} else {
  loadBookings();
  loadWaitlist();
}
