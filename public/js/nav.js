import { clearSession, getSession } from './session.js';
import { el } from './ui.js';

export function renderNav() {
  const nav = document.querySelector('#nav');
  if (!nav) {
    return;
  }

  const session = getSession();
  const links = [
    el('a', { className: 'nav-link', href: '/' }, 'Events'),
  ];
  if (!session) {
    links.push(el('a', { className: 'nav-link', href: '/login.html' }, 'Log in'));
  } else {
    if (session.user.role === 'attendee') {
      links.push(el('a', { className: 'nav-link', href: '/tickets.html' }, 'My tickets'));
    } else if (session.user.role === 'organizer') {
      links.push(el('a', { className: 'nav-link', href: '/organizer.html' }, 'My events'));
    } else if (session.user.role === 'staff') {
      links.push(el('a', { className: 'nav-link', href: '/checkin.html' }, 'Check in'));
    }
    links.push(el('span', { className: 'nav-user' }, [
      el('strong', {}, session.user.name),
      el('span', { className: 'nav-role' }, session.user.role),
    ]));
    links.push(el('button', {
      className: 'nav-logout',
      type: 'button',
      on: {
        click: () => {
          clearSession();
          window.location.assign('/');
        },
      },
    }, 'Log out'));
  }

  nav.replaceChildren(...links);
}
