const SESSION_KEY = 'gather.session';

export function getSession() {
  try {
    const stored = globalThis.localStorage?.getItem(SESSION_KEY);
    if (!stored) {
      return null;
    }
    const session = JSON.parse(stored);
    if (
      typeof session?.token !== 'string' ||
      session.token === '' ||
      session.user === null ||
      typeof session.user !== 'object'
    ) {
      globalThis.localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return session;
  } catch {
    return null;
  }
}

export function saveSession({ token, user }) {
  if (
    typeof token !== 'string' ||
    token === '' ||
    user === null ||
    typeof user !== 'object'
  ) {
    throw new TypeError('A token and user are required to save a session.');
  }
  if (!globalThis.localStorage) {
    throw new Error('Browser storage is not available.');
  }
  globalThis.localStorage.setItem(SESSION_KEY, JSON.stringify({ token, user }));
}

export function clearSession() {
  globalThis.localStorage?.removeItem(SESSION_KEY);
}
