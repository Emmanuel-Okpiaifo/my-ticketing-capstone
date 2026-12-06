import { signup } from '../api.js';
import { completeAuth } from '../auth.js';
import { renderNav } from '../nav.js';
import { animateEntrance } from '../ui.js';

const loading = document.querySelector('#signup-loading');
const errorMessage = document.querySelector('#signup-error');
const statusMessage = document.querySelector('#signup-status');
const content = document.querySelector('#signup-content');
const signupForm = document.querySelector('#signup-form');

renderNav();

signupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(signupForm);
  completeAuth({
    action: () => signup({
      name: String(data.get('name') ?? ''),
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
      role: String(data.get('role') ?? 'attendee'),
    }),
    form: signupForm,
    loading,
    errorMessage,
    statusMessage,
    submitLabel: 'Create account',
    progressMessage: 'Creating your account…',
  });
});

loading.hidden = true;
content.hidden = false;
animateEntrance(content);
