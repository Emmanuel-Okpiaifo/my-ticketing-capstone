import { listEvents } from '../api.js';
import { renderNav } from '../nav.js';
import { attachEventImageFallback, eventImageAlt, eventImageUrl } from '../eventImages.js';
import { el, formatDate, formatMoney, showToast } from '../ui.js';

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

function eventDateBadge(dateString) {
  const date = new Date(dateString);
  return {
    month: new Intl.DateTimeFormat('en-NG', { month: 'short' }).format(date).toUpperCase(),
    day: new Intl.DateTimeFormat('en-NG', { day: 'numeric' }).format(date),
  };
}

function eventCard(event) {
  const firstTier = event.tiers.find((tier) => tier.remaining > 0);
  const soldOut = event.tiers.length > 0 && !firstTier;
  const dateBadge = eventDateBadge(event.startsAt);
  const image = el('img', {
    src: eventImageUrl(event, 800),
    alt: eventImageAlt(event),
    loading: 'lazy',
    width: 800,
    height: 450,
  });
  attachEventImageFallback(image, event);
  return el('article', {
    className: `event-card${soldOut ? ' event-card-sold-out' : ''}`,
  }, [
    el('a', {
      className: 'event-photo',
      href: `/event.html?id=${encodeURIComponent(event.id)}`,
      'aria-label': `View ${event.title}`,
    }, [
      image,
      el('span', { className: 'date-badge', 'aria-label': formatDate(event.startsAt) }, [
        el('span', {}, dateBadge.month),
        el('strong', {}, dateBadge.day),
      ]),
    ]),
    el('div', { className: 'kente-strip', 'aria-hidden': 'true' }),
    el('div', { className: 'event-card-body' }, [
      el('h3', { className: 'event-card-title' }, [
        el('a', { href: `/event.html?id=${encodeURIComponent(event.id)}` }, event.title),
      ]),
      el('p', { className: 'event-card-location' }, [
        el('span', { 'aria-hidden': 'true' }, '⌖'),
        ` ${event.venue}`,
      ]),
      el('p', { className: 'event-card-date' }, `${event.city} · ${formatDate(event.startsAt)}`),
      el('div', { className: 'event-card-footer' }, [
        el('div', { className: 'event-price' }, [
          el('span', { className: 'from-label' }, 'FROM'),
          el('strong', { className: 'event-card-price' }, event.cheapestPriceCents === null
            ? 'No tickets'
            : formatMoney(event.cheapestPriceCents)),
        ]),
        soldOut
          ? el('span', { className: 'sold-out-chip' }, 'Sold out')
          : el('span', { className: 'seats-chip' },
              event.availableSeats === 1 ? '1 seat left' : `${event.availableSeats} seats left`),
      ]),
    ]),
  ]);
}

function currentFilters() {
  const formData = new FormData(form);
  const filters = {
    q: String(formData.get('q') ?? '').trim(),
    city: String(formData.get('city') ?? ''),
    from: String(formData.get('from') ?? ''),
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
    events.forEach((event) => eventList.append(eventCard(event)));
  } catch (error) {
    if (thisRequest !== requestVersion) return;
    eventList.replaceChildren();
    resultsCount.textContent = 'Events could not be loaded';
    const text = error.message || 'Something went wrong while loading events.';
    showError(text);
    if (error.code !== 'VALIDATION') {
      showToast(text, 'error');
    }
  }
}

form.addEventListener('input', loadEvents);
form.addEventListener('change', loadEvents);
form.addEventListener('submit', (event) => {
  event.preventDefault();
  loadEvents();
});
for (const chip of document.querySelectorAll('[data-city-filter]')) {
  chip.addEventListener('click', () => {
    form.elements.city.value = chip.dataset.cityFilter;
    loadEvents();
  });
}

function openPhotoCreditsFromHash() {
  if (window.location.hash !== '#photo-credits') {
    return;
  }
  const details = document.querySelector('#photo-credits');
  if (!details) {
    return;
  }
  details.open = true;
  requestAnimationFrame(() => {
    details.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
}

window.addEventListener('hashchange', openPhotoCreditsFromHash);
openPhotoCreditsFromHash();
loadEvents().finally(openPhotoCreditsFromHash);
