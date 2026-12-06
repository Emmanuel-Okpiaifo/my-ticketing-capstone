import { login, signup } from '../api.js';
import { renderNav } from '../nav.js';
import { saveSession } from '../session.js';

const loading = document.querySelector('#login-loading');
const errorMessage = document.querySelector('#login-error');
const statusMessage = document.querySelector('#login-status');
const forms = document.querySelector('#auth-forms');
const loginForm = document.querySelector('#login-form');
const signupForm = document.querySelector('#signup-form');

renderNav();

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  statusMessage.hidden = true;
}

function destination(user) {
  const next = new URLSearchParams(window.location.search).get('next');
  if (next?.startsWith('/') && !next.startsWith('//')) {
    const target = new URL(next, window.location.origin);
    if (target.origin === window.location.origin) {
      return `${target.pathname}${target.search}${target.hash}`;
    }
  }
  if (user.role === 'attendee') {
    return '/tickets.html';
  }
  if (user.role === 'organizer') {
    return '/organizer.html';
  }
  if (user.role === 'staff') {
    return '/checkin.html';
  }
  return '/';
}

function setBusy(form, busy, label) {
  const button = form.querySelector('button[type="submit"]');
  button.disabled = busy;
  button.textContent = busy ? 'Please wait…' : label;
}

async function completeAuth(action, form, label) {
  errorMessage.hidden = true;
  statusMessage.hidden = true;
  setBusy(form, true, label);
  loading.textContent = 'Signing you in…';
  loading.hidden = false;
  try {
    const result = await action();
    saveSession(result);
    statusMessage.textContent = 'Account ready. Taking you to Gather…';
    statusMessage.hidden = false;
    window.location.assign(destination(result.user));
  } catch (error) {
    showError(error.message || 'We could not complete that request.');
  } finally {
    loading.hidden = true;
    setBusy(form, false, label);
  }
}

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(loginForm);
  completeAuth(() => login({
    email: String(data.get('email') ?? ''),
    password: String(data.get('password') ?? ''),
  }), loginForm, 'Log in');
});

signupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(signupForm);
  completeAuth(() => signup({
    name: String(data.get('name') ?? ''),
    email: String(data.get('email') ?? ''),
    password: String(data.get('password') ?? ''),
    role: String(data.get('role') ?? 'attendee'),
  }), signupForm, 'Create account');
});

loading.hidden = true;
forms.hidden = false;
