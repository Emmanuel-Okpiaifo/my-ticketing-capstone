import { listEvents } from '../api.js';
import { renderNav } from '../nav.js';
import { el, eventArtClass, formatDate, formatMoney } from '../ui.js';

const form = document.querySelector('#event-filters');
const eventList = document.querySelector('#event-list');
const resultsCount = document.querySelector('#results-count');
const errorMessage = document.querySelector('#home-error');
let requestVersion = 0;

renderNav();

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
}

function clearError() {
  errorMessage.textContent = '';
  errorMessage.hidden = true;
}

function eventCard(event, index) {
  const firstTier = event.tiers.find((tier) => tier.remaining > 0);
  const card = el('article', { className: 'event-card' }, [
    el('a', {
      className: `event-card-art ${eventArtClass(event.city)}`,
      href: `/event.html?id=${encodeURIComponent(event.id)}`,
      'aria-label': `View ${event.title}`,
    }, [
      el('span', { className: 'card-number', 'aria-hidden': 'true' }, String(index + 1).padStart(2, '0')),
      el('span', { className: 'card-art-title', 'aria-hidden': 'true' }, event.city.toUpperCase()),
      el('span', { className: 'card-art-mark', 'aria-hidden': 'true' }, '✳'),
    ]),
    el('div', { className: 'event-card-body' }, [
      el('div', { className: 'card-date-row' }, [
        el('span', { className: 'card-date' }, formatDate(event.startsAt)),
        firstTier
          ? el('span', {
              className: 'availability-dot',
              'aria-label': `${event.availableSeats} ${event.availableSeats === 1 ? 'seat' : 'seats'} available`,
            })
          : el('span', { className: 'sold-out-chip' }, 'Sold out'),
      ]),
      el('h3', { className: 'event-card-title' }, [
        el('a', { href: `/event.html?id=${encodeURIComponent(event.id)}` }, event.title),
      ]),
      el('p', { className: 'event-card-location' }, [
        el('span', { 'aria-hidden': 'true' }, '↗'),
        ` ${event.venue} · ${event.city}`,
      ]),
      el('div', { className: 'event-card-footer' }, [
        el('span', { className: 'from-label' }, 'FROM'),
        el('strong', { className: 'event-card-price' }, event.cheapestPriceCents === null
          ? 'No tickets'
          : formatMoney(event.cheapestPriceCents)),
        el('a', {
          className: 'card-arrow',
          href: `/event.html?id=${encodeURIComponent(event.id)}`,
          'aria-label': `View tickets for ${event.title}`,
        }, '↗'),
      ]),
    ]),
  ]);
  return card;
}

function currentFilters() {
  const formData = new FormData(form);
  const filters = {
    q: String(formData.get('q') ?? '').trim(),
    city: String(formData.get('city') ?? ''),
    sort: String(formData.get('sort') ?? 'date'),
    onlyAvailable: formData.get('onlyAvailable') === 'on',
  };
  const maxPrice = String(formData.get('maxPrice') ?? '').trim();
  if (maxPrice !== '') {
    const naira = Number(maxPrice);
    if (!Number.isSafeInteger(naira) || naira < 0) {
      throw Object.assign(new Error('Enter a whole-number maximum price.'), { code: 'VALIDATION' });
    }
    filters.maxPriceCents = naira * 100;
  }
  return filters;
}

async function loadEvents() {
  const thisRequest = ++requestVersion;
  clearError();
  resultsCount.textContent = 'Finding the good stuff…';
  eventList.replaceChildren(el('p', { className: 'loading-message' }, 'Finding your next good time…'));
  try {
    const { events } = await listEvents(currentFilters());
    if (thisRequest !== requestVersion) return;
    eventList.replaceChildren();
    resultsCount.textContent = `${events.length} ${events.length === 1 ? 'event' : 'events'} worth showing up for`;
    if (events.length === 0) {
      eventList.append(el('div', { className: 'empty-state' }, [
        el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '✳'),
        el('h3', {}, 'Nothing on this list. Yet.'),
        el('p', {}, 'Try a different search or open up your filters.'),
      ]));
      return;
    }
    events.forEach((event, index) => eventList.append(eventCard(event, index)));
  } catch (error) {
    if (thisRequest !== requestVersion) return;
    eventList.replaceChildren();
    resultsCount.textContent = 'Events could not be loaded';
    showError(error.message || 'Something went wrong while loading events.');
  }
}

form.addEventListener('input', loadEvents);
form.addEventListener('change', loadEvents);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  loadEvents();
});
loadEvents();
