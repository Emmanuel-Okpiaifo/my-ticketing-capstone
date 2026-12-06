import { checkInTicket, listMyAssignedEvents, listMyEvents } from '../api.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';
import { animateEntrance, el, formatDate } from '../ui.js';

renderNav();

const session = getSession();
const loginPrompt = document.querySelector('#checkin-login');
const forbiddenPrompt = document.querySelector('#checkin-forbidden');
const content = document.querySelector('#checkin-content');
const eventsStatus = document.querySelector('#events-status');
const eventField = document.querySelector('#event-selection-field');
const form = document.querySelector('#checkin-form');
const submit = document.querySelector('#checkin-submit');
const result = document.querySelector('#checkin-result');
const eventSelect = document.querySelector('#event-id');
const codeInput = document.querySelector('#ticket-code');
const scanButton = document.querySelector('#scan');
const video = document.querySelector('#camera');

function showExpiredSession() {
  content.hidden = true;
  loginPrompt.querySelector('p').textContent = 'Your session has expired. Please log in again.';
  loginPrompt.hidden = false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('gather:session-expired', showExpiredSession);
}

if (!session) {
  loginPrompt.hidden = false;
} else if (!['staff', 'organizer'].includes(session.user.role)) {
  forbiddenPrompt.hidden = false;
} else {
  content.hidden = false;
  loadEvents();
  eventSelect.addEventListener('change', () => {
    if (eventSelect.value) {
      eventsStatus.hidden = true;
      eventsStatus.className = 'status-message';
    }
  });
  eventSelect.addEventListener('invalid', () => {
    if (!eventSelect.value) {
      eventsStatus.className = 'status-message error-message';
      eventsStatus.textContent = 'Choose an event first.';
      eventsStatus.hidden = false;
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    result.hidden = true;
    if (!form.elements.eventId.value.trim()) {
      eventsStatus.className = 'status-message error-message';
      eventsStatus.textContent = 'Choose an event first.';
      eventsStatus.hidden = false;
      eventSelect.focus();
      return;
    }
    eventsStatus.hidden = true;
    submit.disabled = true;
    let sessionExpired = false;
    try {
      const admission = await checkInTicket({
        eventId: form.elements.eventId.value.trim(),
        code: form.elements.code.value.trim(),
      });
      result.className = 'status-message success-message checkin-result checkin-result-admit';
      result.replaceChildren(
        el('span', { className: 'checkin-result-mark', 'aria-hidden': 'true' }, '✓'),
        el('h2', {}, 'Admit'),
        el('p', {}, `Admits ${admission.quantity} people`),
        el('p', {}, `${admission.quantity} × ${admission.tierName}`),
        el('p', {}, `Booking ${admission.reference}`),
      );
    } catch (error) {
      if (error.code === 'UNAUTHENTICATED') {
        sessionExpired = true;
        showExpiredSession();
        return;
      }
      const alreadyUsed = error.code === 'ALREADY_CHECKED_IN';
      result.className = `status-message ${alreadyUsed ? 'checkin-result-used' : 'error-message'} checkin-result ${alreadyUsed ? 'checkin-result-used' : 'checkin-result-denied'}`;
      const reasons = {
        INVALID_TICKET: 'Not a valid ticket. It was edited or made up.',
        ALREADY_CHECKED_IN: 'Already used.',
        TICKET_CANCELLED: 'This booking was cancelled or refunded.',
        WRONG_EVENT: 'This ticket is for a different event.',
        NOT_PAID: 'This booking is not paid.',
        RATE_LIMITED: 'Too many scans. Wait a moment.',
      };
      result.replaceChildren(
        ...(alreadyUsed ? [el('span', { className: 'checkin-result-mark', 'aria-hidden': 'true' }, '✓')] : []),
        el('h2', {}, 'Do not admit'),
        el('p', {}, reasons[error.code] ?? error.message),
      );
      if (error.code === 'ALREADY_CHECKED_IN' && error.details?.firstUsedAt) {
        result.append(el('p', {}, `First used ${formatDate(error.details.firstUsedAt)}.`));
      }
    } finally {
      if (!sessionExpired) {
        codeInput.value = '';
        codeInput.focus();
        result.hidden = false;
        animateEntrance(result);
      }
      submit.disabled = false;
    }
  });
  setupCamera();
}

async function loadEvents() {
  try {
    const { events } = session.user.role === 'staff'
      ? await listMyAssignedEvents()
      : await listMyEvents();
    if (events.length === 0) {
      eventSelect.disabled = true;
      eventField.hidden = true;
      eventsStatus.textContent = session.user.role === 'staff'
        ? 'You are not assigned to any events yet. Ask an organizer to add you.'
        : 'No events to check in.';
      eventsStatus.hidden = false;
      return;
    }
    eventField.hidden = false;
    eventSelect.disabled = false;
    eventSelect.replaceChildren(
      el('option', { value: '' }, 'Select an event'),
      ...events.map((event) =>
        el('option', { value: event.id }, `${event.title} (${formatDate(event.startsAt)})`)
      ),
    );
    eventsStatus.textContent = '';
    eventsStatus.hidden = true;
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      showExpiredSession();
    } else {
      eventsStatus.textContent = `Could not load events: ${error.message}`;
      eventsStatus.className = 'status-message error-message';
      eventsStatus.hidden = false;
    }
  }
}

async function setupCamera() {
  if (!('BarcodeDetector' in window) || !navigator.mediaDevices?.getUserMedia) {
    return;
  }
  try {
    const Detector = window.BarcodeDetector;
    if (!(await Detector.getSupportedFormats()).includes('qr_code')) {
      return;
    }
    scanButton.hidden = false;
    scanButton.addEventListener('click', async () => {
      let stream;
      let animationFrame;
      const stopCamera = () => {
        if (animationFrame !== undefined) {
          cancelAnimationFrame(animationFrame);
        }
        for (const track of stream?.getTracks() ?? []) {
          track.stop();
        }
        video.srcObject = null;
        video.hidden = true;
        scanButton.disabled = false;
      };
      try {
        scanButton.disabled = true;
        const detector = new Detector({ formats: ['qr_code'] });
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment' },
        });
        video.srcObject = stream;
        video.hidden = false;
        await video.play();
        const detectFrame = async () => {
          try {
            const [barcode] = await detector.detect(video);
            if (barcode) {
              stopCamera();
              codeInput.value = barcode.rawValue;
              if (form.reportValidity()) {
                form.requestSubmit();
              } else {
                codeInput.value = '';
                codeInput.focus();
              }
              return;
            }
            animationFrame = requestAnimationFrame(detectFrame);
          } catch {
            stopCamera();
            scanButton.hidden = true;
          }
        };
        animationFrame = requestAnimationFrame(detectFrame);
      } catch {
        stopCamera();
        scanButton.hidden = true;
      }
    });
  } catch {
    scanButton.hidden = true;
  }
}
