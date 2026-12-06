import { signToken } from '../../src/lib/token.js';

export const TEST_AUTH_SECRET = 'test-only-secret-for-event-ticketing';

export function bearer(userId, role) {
  const token = signToken({ sub: userId, role }, TEST_AUTH_SECRET);
  return `Bearer ${token}`;
}

export async function addUser(repository, id, role) {
  return repository.insertUser({
    id,
    name: id,
    email: `${id}@example.test`,
    role,
    passwordHash: null,
  });
}
