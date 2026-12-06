import { saveSession } from './session.js';
import { showToast } from './ui.js';

export function destinationFor(user) {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next?.startsWith('/') && !next.startsWith('//')) {
    const target = new URL(next, window.location.origin);
    if (target.origin === window.location.origin) {
      return `${target.pathname}${target.search}${target.hash}`;
    }
  }
  if (user.role === 'attendee') return '/tickets.html';
  if (user.role === 'organizer') return '/organizer.html';
  if (user.role === 'staff') return '/checkin.html';
  return '/';
}

export async function completeAuth({
  action,
  form,
  loading,
  errorMessage,
  statusMessage,
  submitLabel,
  progressMessage,
}) {
  errorMessage.hidden = true;
  statusMessage.hidden = true;
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  button.textContent = 'Please wait…';
  loading.textContent = progressMessage;
  loading.hidden = false;
  try {
    const result = await action();
    saveSession(result);
    statusMessage.textContent = 'Account ready. Taking you to Gather…';
    statusMessage.hidden = false;
    window.location.assign(destinationFor(result.user));
  } catch (error) {
    const message = error.message || 'We could not complete that request.';
    errorMessage.textContent = message;
    errorMessage.hidden = false;
    statusMessage.hidden = true;
    showToast(message, 'error');
  } finally {
    loading.hidden = true;
    button.disabled = false;
    button.textContent = submitLabel;
  }
}
