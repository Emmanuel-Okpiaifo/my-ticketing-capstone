import { el } from './ui.js';
import { testCardForToken } from './paymentTestCards.js';

const STORAGE_KEY = 'gatherpay.saved-demo-card-tokens.v1';

if (typeof document !== 'undefined') {
  document.addEventListener('pointerdown', (event) => {
    for (const panel of document.querySelectorAll('.saved-demo-cards:not([hidden])')) {
      const container = panel.closest('.payment-card-fields');
      if (container && !container.contains(event.target)) {
        panel.hidden = true;
      }
    }
  });
}

function getStorage(storage) {
  const resolved = storage ?? globalThis.localStorage;
  if (!resolved || typeof resolved.getItem !== 'function' || typeof resolved.setItem !== 'function') {
    throw new Error('Saved demo cards are unavailable in this browser.');
  }
  return resolved;
}

function readTokens(storage) {
  const resolved = getStorage(storage);
  const serialized = resolved.getItem(STORAGE_KEY);
  if (serialized === null) {
    return [];
  }

  let tokens;
  try {
    tokens = JSON.parse(serialized);
  } catch {
    throw new Error('Saved demo cards could not be read. Clear them from browser storage and try again.');
  }
  if (
    !Array.isArray(tokens) ||
    tokens.some((token) => !testCardForToken(token)) ||
    new Set(tokens).size !== tokens.length
  ) {
    throw new Error('Saved demo cards contain invalid data. Clear them from browser storage and try again.');
  }
  return tokens;
}

export function listSavedDemoCards(storage) {
  return readTokens(storage).map((token) => {
    const { brand, last4, outcome } = testCardForToken(token);
    return { token, brand, last4, outcome };
  });
}

export function saveDemoCardToken(token, storage) {
  if (!testCardForToken(token)) {
    throw new Error('Only supported GatherPay demo test cards can be saved.');
  }
  const resolved = getStorage(storage);
  const tokens = readTokens(resolved);
  if (!tokens.includes(token)) {
    resolved.setItem(STORAGE_KEY, JSON.stringify([...tokens, token]));
  }
  return listSavedDemoCards(resolved);
}

export function removeDemoCardToken(token, storage) {
  const resolved = getStorage(storage);
  const tokens = readTokens(resolved);
  resolved.setItem(STORAGE_KEY, JSON.stringify(tokens.filter((savedToken) => savedToken !== token)));
  return listSavedDemoCards(resolved);
}

export function numberForSavedDemoCard(token) {
  return testCardForToken(token)?.number ?? null;
}

function renderPicker(panel, onUse) {
  const cards = listSavedDemoCards();
  const entries = cards.map((card) => el('div', { className: 'saved-demo-card' }, [
    el('button', {
      className: 'saved-demo-card-use',
      type: 'button',
      on: {
        click: () => {
          onUse(card);
          panel.hidden = true;
        },
      },
    }, [
      el('strong', {}, `${card.brand} ending in ${card.last4}`),
      el('span', {}, card.outcome === 'approved' ? 'Successful test card' : 'Declined test card'),
    ]),
    el('button', {
      className: 'saved-demo-card-remove',
      type: 'button',
      'aria-label': `Remove saved test card ending in ${card.last4}`,
      on: {
        click: () => {
          try {
            removeDemoCardToken(card.token);
            renderPicker(panel, onUse);
          } catch (error) {
            panel.replaceChildren(el('p', { className: 'saved-demo-cards-empty' }, error.message));
          }
        },
      },
    }, 'Remove'),
  ]));
  panel.replaceChildren(
    el('p', { className: 'saved-demo-cards-title' }, 'Saved GatherPay demo cards'),
    ...(entries.length
      ? entries
      : [el('p', { className: 'saved-demo-cards-empty' }, 'No saved test cards on this device yet.')]),
  );
  panel.hidden = entries.length === 0;
}

export function attachSavedDemoCardPicker(container, panel, inputs, onUse) {
  container.addEventListener('focusin', (event) => {
    if (!inputs.includes(event.target)) {
      return;
    }
    try {
      renderPicker(panel, onUse);
    } catch (error) {
      panel.replaceChildren(el('p', { className: 'saved-demo-cards-empty' }, error.message));
      panel.hidden = false;
    }
  });
}
