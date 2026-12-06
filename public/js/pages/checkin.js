import { checkInTicket, listEvents } from '../api.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';
import { el, formatDate } from '../ui.js';

renderNav();

const session = getSession();
const loginPrompt = document.querySelector('#checkin-login');
const content = document.querySelector('#checkin-content');
const eventsStatus = document.querySelector('#events-status');
const form = document.querySelector('#checkin-form');
const submit = document.querySelector('#checkin-submit');
const result = document.querySelector('#checkin-result');
const eventSelect = document.querySelector('#event-id');
const codeInput = document.querySelector('#ticket-code');
const scanButton = document.querySelector('#scan');
const video = document.querySelector('#camera');

if (session?.user.role !== 'staff') {
  loginPrompt.hidden = false;
} else {
  content.hidden = false;
  loadEvents();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    result.hidden = true;
    submit.disabled = true;
    try {
      const admission = await checkInTicket({
        eventId: form.elements.eventId.value.trim(),
        code: form.elements.code.value.trim(),
      });
      result.className = 'status-message success-message checkin-result';
      result.replaceChildren(
        el('h2', {}, 'Admit'),
        el('p', {}, `${admission.quantity} × ${admission.tierName}`),
        el('p', {}, `Booking ${admission.reference}`),
      );
    } catch (error) {
      result.className = 'status-message error-message checkin-result';
      const reasons = {
        INVALID_TICKET: 'Not a valid ticket. It was edited or made up.',
        ALREADY_CHECKED_IN: 'Already used.',
        TICKET_CANCELLED: 'This booking was cancelled or refunded.',
        WRONG_EVENT: 'This ticket is for a different event.',
        NOT_PAID: 'This booking is not paid.',
        RATE_LIMITED: 'Too many scans. Wait a moment.',
      };
      result.replaceChildren(
        el('h2', {}, 'Do not admit'),
        el('p', {}, reasons[error.code] ?? error.message),
      );
      if (error.code === 'ALREADY_CHECKED_IN' && error.details?.firstUsedAt) {
        result.append(el('p', {}, `First used ${formatDate(error.details.firstUsedAt)}.`));
      }
    } finally {
      codeInput.value = '';
      codeInput.focus();
      result.hidden = false;
      submit.disabled = false;
    }
  });
  setupCamera();
}

async function loadEvents() {
  try {
    const { events } = await listEvents({ sort: 'date' });
    if (events.length === 0) {
      eventSelect.disabled = true;
      eventsStatus.textContent = 'No published events.';
      eventsStatus.hidden = false;
      return;
    }
    eventSelect.replaceChildren(
      el('option', { value: '' }, 'Select an event'),
      ...events.map((event) =>
        el('option', { value: event.id }, `${event.title} (${formatDate(event.startsAt)})`)
      ),
    );
    eventsStatus.textContent = '';
    eventsStatus.hidden = true;
  } catch (error) {
    eventsStatus.textContent = `Could not load events: ${error.message}`;
    eventsStatus.className = 'status-message error-message';
    eventsStatus.hidden = false;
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
