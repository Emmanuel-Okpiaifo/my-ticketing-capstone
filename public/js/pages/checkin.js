import { checkInTicket } from '../api.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';

renderNav();

const session = getSession();
const loginPrompt = document.querySelector('#checkin-login');
const content = document.querySelector('#checkin-content');
const form = document.querySelector('#checkin-form');
const submit = document.querySelector('#checkin-submit');
const result = document.querySelector('#checkin-result');

if (session?.user.role !== 'staff') {
  loginPrompt.hidden = false;
} else {
  content.hidden = false;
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
      result.textContent = `Admitted ${admission.quantity} ${admission.tierName} ticket(s). Checked in at ${admission.checkedInAt}.`;
    } catch (error) {
      result.className = 'status-message error-message checkin-result';
      result.textContent = error.details?.firstUsedAt
        ? `${error.message} First used at ${error.details.firstUsedAt}.`
        : error.message;
    } finally {
      result.hidden = false;
      submit.disabled = false;
    }
  });
}
