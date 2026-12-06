import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

function readPublic(path) {
  return readFileSync(new URL(`../public/${path}`, import.meta.url), 'utf8');
}

test('event edit and signup forms declare the server-side length limits', () => {
  const organizerHtml = readPublic('organizer.html');
  const signupHtml = readPublic('signup.html');
  const organizerJs = readPublic('js/pages/organizer.js');

  assert.match(organizerHtml, /name="title"[^>]*maxlength="120"/);
  assert.match(organizerHtml, /name="city"[^>]*maxlength="80"/);
  assert.match(organizerHtml, /name="venue"[^>]*maxlength="80"/);
  assert.match(organizerHtml, /name="description"[^>]*maxlength="2000"/);
  assert.match(signupHtml, /name="name"[^>]*maxlength="80"/);
  assert.match(organizerJs, /maxLength:\s*60/);
  assert.match(organizerJs, /max:\s*'100000'/);
  assert.match(organizerJs, /updateEvent\(editingEventId,\s*input\)/);
  assert.match(organizerJs, /'Edit'/);
});

test('event descriptions and organizer card text wrap long unbroken values', () => {
  const styles = readPublic('css/styles.css');
  assert.match(styles, /\.event-description\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(styles, /\.event-venue\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(styles, /\.event-hero-copy \.eyebrow\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(styles, /\.organizer-event-card \.panel-title,\s*\.organizer-event-card \.booking-event-meta\s*\{[^}]*overflow-wrap:\s*anywhere;/s);
  assert.match(styles, /\.organizer-event-heading > div:first-child\s*\{[^}]*min-width:\s*0;/s);
});

test('gold accent text on light backgrounds uses the darker gold token', () => {
  const styles = readPublic('css/styles.css');
  assert.match(styles, /--gold-text:\s*#7A5A00/i);
  assert.match(styles, /\.accent-text\s*\{[^}]*color:\s*var\(--gold-text\)/s);
  assert.match(styles, /\.hero \.accent-text,\s*\.site-footer \.accent-text,\s*\.checkout-intro \.accent-text\s*\{[^}]*color:\s*var\(--gold\)/s);
  assert.match(styles, /\.brand-period\s*\{[^}]*color:\s*var\(--gold\)/s);
  assert.match(styles, /\.hold-timer strong\s*\{[^}]*color:\s*var\(--gold\)/s);
  assert.match(styles, /\.ticket-payment-note strong,\s*\.waitlist-offer-countdown strong\s*\{[^}]*color:\s*var\(--gold-text\)/s);
});

test('organizer edit mode can return to the create form', () => {
  const organizerJs = readPublic('js/pages/organizer.js');
  assert.match(organizerJs, /'Cancel edit'/);
  assert.match(organizerJs, /cancelEditButton\.hidden\s*=\s*false/);
  assert.match(organizerJs, /function resetCreateForm\(\)[\s\S]*createFormTitle\.textContent\s*=\s*'Create an event'/);
  assert.match(organizerJs, /function resetCreateForm\(\)[\s\S]*cancelEditButton\.hidden\s*=\s*true/);
});

test('text color tokens meet the requested darker contrast values', () => {
  const styles = readPublic('css/styles.css');
  assert.match(styles, /--terracotta-text:\s*#A8401F/i);
  assert.match(styles, /--subtle:\s*#6B675E/i);
  assert.match(styles, /\.event-venue[^}]*color:\s*var\(--terracotta-text\)/s);
  assert.match(styles, /\.search-icon-chip[^}]*color:\s*var\(--terracotta-text\)/s);
  assert.match(styles, /\.booking-details dt[^}]*color:\s*var\(--subtle\)/s);
});

test('protected pages show the existing login section when a session expires', () => {
  for (const [file, promptId] of [
    ['js/pages/tickets.js', '#tickets-login'],
    ['js/pages/organizer.js', '#organizer-login'],
    ['js/pages/checkin.js', '#checkin-login'],
  ]) {
    const source = readPublic(file);
    assert.match(source, /gather:session-expired/);
    assert.match(source, /Your session has expired\. Please log in again\./);
    assert.ok(source.includes(promptId));
    assert.match(source, /content\.hidden\s*=\s*true/);
  }

  const nav = readPublic('js/nav.js');
  const api = readPublic('js/api.js');
  assert.match(nav, /gather:session-expired[\s\S]*renderNav/);
  assert.match(api, /clearSession\(\);[\s\S]{0,180}dispatchEvent\(new Event\('gather:session-expired'\)\)/);
});

test('desktop layouts reflow from a wide screen down to a laptop width', () => {
  const styles = readPublic('css/styles.css');
  assert.match(styles, /@media \(min-width: 1600px\)[\s\S]*\.discovery-section\s*\{[^}]*min\(1520px,/);
  assert.match(styles, /@media \(max-width: 1280px\)\s*\{[^}]*\.event-grid\s*\{[^}]*repeat\(3,\s*minmax\(0,\s*1fr\)\)/);
  assert.match(styles, /\.search-pill\s*\{[^}]*minmax\(0,\s*1\.55fr\)\s*minmax\(0,\s*\.85fr\)\s*minmax\(0,\s*\.85fr\)\s*auto/s);
  assert.match(styles, /\.nav-user strong\s*\{[^}]*text-overflow:\s*ellipsis/s);
  assert.match(styles, /@media \(max-width: 980px\)[\s\S]*\.add-tier-form\s*\{[^}]*repeat\(2,\s*minmax\(0,\s*1fr\)\)/);
});

test('payment-card helpers are imported from their dedicated module', () => {
  for (const file of ['js/pages/event.js', 'js/pages/tickets.js']) {
    const source = readPublic(file);
    assert.match(source, /from '\.\.\/paymentTestCards\.js'/);
    assert.doesNotMatch(source, /paymentTokenForCardNumber from '\.\.\/mockApi\.js'/);
  }
});
