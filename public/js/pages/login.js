import { login } from '../api.js';
import { completeAuth } from '../auth.js';
import { renderNav } from '../nav.js';
import { animateEntrance } from '../ui.js';

const loading = document.querySelector('#login-loading');
const errorMessage = document.querySelector('#login-error');
const statusMessage = document.querySelector('#login-status');
const forms = document.querySelector('#auth-forms');
const loginForm = document.querySelector('#login-form');

renderNav();

loginForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const data = new FormData(loginForm);
  completeAuth({
    action: () => login({
      email: String(data.get('email') ?? ''),
      password: String(data.get('password') ?? ''),
    }),
    form: loginForm,
    loading,
    errorMessage,
    statusMessage,
    submitLabel: 'Log in',
    progressMessage: 'Signing you in…',
  });
});

loading.hidden = true;
forms.hidden = false;
animateEntrance(forms);
