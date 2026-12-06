import {
  addTier,
  createEvent,
  listMyEvents,
  publishEvent,
  unpublishEvent,
} from '../api.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';
import { el, formatDate, formatMoney } from '../ui.js';

const loading = document.querySelector('#organizer-loading');
const errorMessage = document.querySelector('#organizer-error');
const loginPrompt = document.querySelector('#organizer-login');
const content = document.querySelector('#organizer-content');
const eventList = document.querySelector('#my-event-list');
const createForm = document.querySelector('#create-event-form');

renderNav();

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function addTierForm(event) {
  const formId = `add-tier-${event.id}`;
  const nameId = `${formId}-name`;
  const priceId = `${formId}-price`;
  const capacityId = `${formId}-capacity`;
  const nameInput = el('input', { id: nameId, name: 'name', type: 'text', required: true });
  const priceInput = el('input', {
    id: priceId,
    name: 'priceNaira',
    type: 'number',
    min: '0',
    step: '0.01',
    inputMode: 'decimal',
    required: true,
  });
  const capacityInput = el('input', {
    id: capacityId,
    name: 'capacity',
    type: 'number',
    min: '1',
    step: '1',
    inputMode: 'numeric',
    required: true,
  });
  const form = el('form', {
    id: formId,
    className: 'add-tier-form',
    on: {
      submit: async (submitEvent) => {
        submitEvent.preventDefault();
        errorMessage.hidden = true;
        const priceNaira = Number(priceInput.value);
        const capacity = Number(capacityInput.value);
        if (!Number.isFinite(priceNaira) || priceNaira < 0 || !Number.isSafeInteger(capacity) || capacity < 1) {
          showError('Enter a valid non-negative price and a positive whole-number capacity.');
          return;
        }
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await addTier(event.id, {
            name: nameInput.value.trim(),
            priceCents: Math.round(priceNaira * 100),
            capacity,
          });
          form.reset();
          await loadMyEvents();
        } catch (error) {
          showError(error.message || 'The ticket tier could not be added.');
        } finally {
          button.disabled = false;
        }
      },
    },
  }, [
    el('div', { className: 'filter-field' }, [
      el('label', { for: nameId }, 'Tier name'),
      nameInput,
    ]),
    el('div', { className: 'filter-field' }, [
      el('label', { for: priceId }, 'Price in naira'),
      priceInput,
    ]),
    el('div', { className: 'filter-field' }, [
      el('label', { for: capacityId }, 'Capacity'),
      capacityInput,
    ]),
    el('button', { className: 'button button-secondary', type: 'submit' }, 'Add tier'),
  ]);
  return form;
}

function eventCard(event) {
  const tiers = event.tiers.length
    ? el('ul', { className: 'organizer-tier-list' }, event.tiers.map((tier) =>
        el('li', { className: 'organizer-tier' }, [
          el('span', {}, `${tier.name} · ${formatMoney(tier.priceCents)}`),
          el('strong', {}, `${tier.sold}/${tier.capacity} sold`),
        ])
      ))
    : el('p', { className: 'empty-tier-note' }, 'No ticket tiers yet.');

  const publishButton = el('button', {
    className: 'button button-primary',
    type: 'button',
    on: {
      click: async () => {
        errorMessage.hidden = true;
        publishButton.disabled = true;
        try {
          if (event.published) {
            await unpublishEvent(event.id);
          } else {
            await publishEvent(event.id);
          }
          await loadMyEvents();
        } catch (error) {
          showError(error.message || 'The event status could not be changed.');
        } finally {
          publishButton.disabled = false;
        }
      },
    },
  }, event.published ? 'Unpublish' : 'Publish');

  return el('article', { className: 'organizer-event-card' }, [
    el('div', { className: 'organizer-event-heading' }, [
      el('div', {}, [
        el('span', {
          className: `booking-status ${event.published ? 'booking-status-published' : 'booking-status-pending'}`,
        }, event.published ? 'Published' : 'Draft'),
        el('h3', { className: 'panel-title' }, event.title),
        el('p', { className: 'booking-event-meta' }, `${event.city} · ${event.venue} · ${formatDate(event.startsAt)}`),
      ]),
      publishButton,
    ]),
    el('div', { className: 'organizer-tiers' }, [
      el('h4', {}, 'Ticket tiers'),
      tiers,
      addTierForm(event),
    ]),
  ]);
}

async function loadMyEvents() {
  loading.hidden = false;
  errorMessage.hidden = true;
  try {
    const { events } = await listMyEvents();
    if (events.length === 0) {
      eventList.replaceChildren(el('div', { className: 'empty-state' }, [
        el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '✳'),
        el('h3', {}, 'Your lineup starts here.'),
        el('p', {}, 'Create an event above, then add ticket tiers and publish it.'),
      ]));
    } else {
      eventList.replaceChildren(...events.map(eventCard));
    }
    content.hidden = false;
  } catch (error) {
    showError(error.message || 'Your events could not be loaded.');
  } finally {
    loading.hidden = true;
  }
}

createForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  errorMessage.hidden = true;
  const data = new FormData(createForm);
  const startValue = String(data.get('startsAt') ?? '');
  let startsAt;
  try {
    startsAt = new Date(startValue).toISOString();
  } catch {
    showError('Choose a valid event start date and time.');
    return;
  }
  const button = createForm.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await createEvent({
      title: String(data.get('title') ?? '').trim(),
      city: String(data.get('city') ?? '').trim(),
      venue: String(data.get('venue') ?? '').trim(),
      startsAt,
    });
    createForm.reset();
    await loadMyEvents();
  } catch (error) {
    showError(error.message || 'The event could not be created.');
  } finally {
    button.disabled = false;
  }
});

if (getSession()?.user.role !== 'organizer') {
  loading.hidden = true;
  loginPrompt.hidden = false;
} else {
  content.hidden = false;
  loadMyEvents();
}
