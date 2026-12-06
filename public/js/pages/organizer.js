import {
  assignStaffToEvent,
  addTier,
  createEvent,
  listEventStaff,
  listMyEvents,
  publishEvent,
  updateEvent,
  unassignStaffFromEvent,
  unpublishEvent,
} from '../api.js';
import { renderNav } from '../nav.js';
import { getSession } from '../session.js';
import { animateEntrance, el, formatDate, formatMoney, showToast } from '../ui.js';

const loading = document.querySelector('#organizer-loading');
const errorMessage = document.querySelector('#organizer-error');
const loginPrompt = document.querySelector('#organizer-login');
const forbiddenPrompt = document.querySelector('#organizer-forbidden');
const content = document.querySelector('#organizer-content');
const eventList = document.querySelector('#my-event-list');
const createForm = document.querySelector('#create-event-form');
const createFormTitle = document.querySelector('#create-event-title');
const createFormSubmit = createForm.querySelector('button[type="submit"]');
const cancelEditButton = el('button', {
  className: 'button button-secondary',
  type: 'button',
  hidden: true,
  on: {
    click: () => resetCreateForm(),
  },
}, 'Cancel edit');
const formActions = el('div', { className: 'organizer-form-actions' });
createFormSubmit.replaceWith(formActions);
formActions.append(createFormSubmit, cancelEditButton);
const eventCount = document.querySelector('#organizer-stat-events');
const publishedCount = document.querySelector('#organizer-stat-published');
const staffCount = document.querySelector('#organizer-stat-staff');
let editingEventId = null;
let sessionExpired = false;

renderNav();

function showExpiredSession() {
  sessionExpired = true;
  content.hidden = true;
  loginPrompt.querySelector('p').textContent = 'Your session has expired. Please log in again.';
  loginPrompt.hidden = false;
}

if (typeof window !== 'undefined') {
  window.addEventListener('gather:session-expired', showExpiredSession);
}

function resetCreateForm() {
  editingEventId = null;
  createForm.reset();
  createFormTitle.textContent = 'Create an event';
  createFormSubmit.textContent = 'Create draft';
  cancelEditButton.hidden = true;
}

function showError(message) {
  errorMessage.textContent = message;
  errorMessage.hidden = false;
  showToast(message, 'error');
}

function addTierForm(event) {
  const formId = `add-tier-${event.id}`;
  const nameId = `${formId}-name`;
  const priceId = `${formId}-price`;
  const capacityId = `${formId}-capacity`;
  const nameInput = el('input', {
    id: nameId,
    name: 'name',
    type: 'text',
    maxLength: 60,
    required: true,
  });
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
    max: '100000',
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
          showToast('Ticket tier added.');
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

function staffSection(event, staffMembers) {
  const emailId = `staff-email-${event.id}`;
  const emailInput = el('input', { id: emailId, name: 'email', type: 'email', required: true });
  const staffList = staffMembers.length
    ? el('div', { className: 'organizer-table-wrap' }, [
        el('table', { className: 'organizer-table' }, [
          el('thead', {}, el('tr', {}, [
            el('th', { scope: 'col' }, 'Name'),
            el('th', { scope: 'col' }, 'Email'),
            el('th', { scope: 'col' }, 'Action'),
          ])),
          el('tbody', {}, staffMembers.map((staff) =>
            el('tr', {}, [
              el('td', {}, staff.name),
              el('td', {}, staff.email),
              el('td', {}, el('button', {
            className: 'button button-secondary',
            type: 'button',
            on: {
              click: async () => {
                errorMessage.hidden = true;
                try {
                  await unassignStaffFromEvent(event.id, staff.email);
                  showToast('Staff member removed from this event.');
                  await loadMyEvents();
                } catch (error) {
                  showError(error.message || 'The staff assignment could not be removed.');
                }
              },
            },
              }, 'Remove')),
            ])
          )),
        ]),
      ])
    : el('p', { className: 'empty-tier-note' }, 'No staff assigned yet.');

  const form = el('form', {
    className: 'organizer-staff-form',
    on: {
      submit: async (submitEvent) => {
        submitEvent.preventDefault();
        errorMessage.hidden = true;
        const button = form.querySelector('button[type="submit"]');
        button.disabled = true;
        try {
          await assignStaffToEvent(event.id, emailInput.value.trim());
          showToast('Staff member assigned to this event.');
          await loadMyEvents();
        } catch (error) {
          showError(error.message || 'The staff member could not be assigned.');
        } finally {
          button.disabled = false;
        }
      },
    },
  }, [
    el('div', { className: 'filter-field' }, [
      el('label', { for: emailId }, 'Staff account email'),
      emailInput,
    ]),
    el('button', { className: 'button button-secondary', type: 'submit' }, 'Assign staff'),
  ]);
  return el('section', { className: 'organizer-staff' }, [
    el('h4', {}, 'Staff'),
    staffList,
    form,
  ]);
}

function eventCard(event, staffMembers) {
  const tiers = event.tiers.length
    ? el('div', { className: 'organizer-table-wrap' }, [
        el('table', { className: 'organizer-table organizer-tier-table' }, [
          el('thead', {}, el('tr', {}, [
            el('th', { scope: 'col' }, 'Ticket tier'),
            el('th', { scope: 'col' }, 'Price'),
            el('th', { scope: 'col' }, 'Sold / capacity'),
          ])),
          el('tbody', {}, event.tiers.map((tier) =>
            el('tr', {}, [
              el('td', {}, tier.name),
              el('td', {}, formatMoney(tier.priceCents)),
              el('td', {}, `${tier.sold}/${tier.capacity}`),
            ])
          )),
        ]),
      ])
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
            showToast('Event unpublished.');
          } else {
            await publishEvent(event.id);
            showToast('Event published.');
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

  const editButton = el('button', {
    className: 'button button-secondary',
    type: 'button',
    on: {
      click: () => {
        editingEventId = event.id;
        createForm.elements.title.value = event.title;
        createForm.elements.city.value = event.city;
        createForm.elements.venue.value = event.venue;
        createForm.elements.description.value = event.description ?? '';
        const startsAt = new Date(event.startsAt);
        createForm.elements.startsAt.value = new Date(
          startsAt.getTime() - startsAt.getTimezoneOffset() * 60000,
        ).toISOString().slice(0, 16);
        createFormTitle.textContent = 'Edit event';
        createFormSubmit.textContent = 'Save changes';
        cancelEditButton.hidden = false;
        createForm.scrollIntoView({ behavior: 'smooth', block: 'center' });
        createForm.elements.title.focus();
      },
    },
  }, 'Edit');

  return el('article', { className: 'organizer-event-card' }, [
    el('div', { className: 'organizer-event-heading' }, [
      el('div', {}, [
        el('span', {
          className: `booking-status ${event.published ? 'booking-status-published' : 'booking-status-pending'}`,
        }, event.published ? 'Published' : 'Draft'),
        el('h3', { className: 'panel-title' }, event.title),
        el('p', { className: 'booking-event-meta' }, `${event.city} · ${event.venue} · ${formatDate(event.startsAt)}`),
      ]),
      el('div', { className: 'organizer-event-actions' }, [editButton, publishButton]),
    ]),
    el('div', { className: 'organizer-tiers' }, [
      el('h4', {}, 'Ticket tiers'),
      tiers,
      addTierForm(event),
    ]),
    staffSection(event, staffMembers),
  ]);
}

async function loadMyEvents() {
  loading.hidden = false;
  errorMessage.hidden = true;
  try {
    const { events } = await listMyEvents();
    if (sessionExpired) {
      return;
    }
    eventCount.textContent = String(events.length);
    publishedCount.textContent = String(events.filter((event) => event.published).length);
    if (events.length === 0) {
      staffCount.textContent = '0';
      eventList.replaceChildren(el('div', { className: 'empty-state' }, [
        el('span', { className: 'empty-mark', 'aria-hidden': 'true' }, '✳'),
        el('h3', {}, 'Your lineup starts here.'),
        el('p', {}, 'Create an event above, then add ticket tiers and publish it.'),
      ]));
    } else {
      const staffLists = await Promise.all(events.map((event) => listEventStaff(event.id)));
      staffCount.textContent = String(staffLists.reduce((count, result) => count + result.staff.length, 0));
      eventList.replaceChildren(...events.map((event, index) =>
        eventCard(event, staffLists[index].staff)
      ));
    }
    if (!sessionExpired) {
      content.hidden = false;
    }
    animateEntrance(eventList);
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      showExpiredSession();
    } else {
      showError(error.message || 'Your events could not be loaded.');
    }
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
    const input = {
      title: String(data.get('title') ?? '').trim(),
      city: String(data.get('city') ?? '').trim(),
      venue: String(data.get('venue') ?? '').trim(),
      description: String(data.get('description') ?? '').trim(),
      startsAt,
    };
    if (editingEventId) {
      await updateEvent(editingEventId, input);
      showToast('Event changes saved.');
    } else {
      await createEvent(input);
      showToast('Event created as a draft.');
    }
    resetCreateForm();
    await loadMyEvents();
  } catch (error) {
    if (error.code === 'UNAUTHENTICATED') {
      showExpiredSession();
    } else {
      showError(error.message || 'The event could not be saved.');
    }
  } finally {
    button.disabled = false;
  }
});

const session = getSession();
if (!session) {
  loading.hidden = true;
  loginPrompt.hidden = false;
} else if (session.user.role !== 'organizer') {
  loading.hidden = true;
  forbiddenPrompt.hidden = false;
} else {
  content.hidden = false;
  loadMyEvents();
}
