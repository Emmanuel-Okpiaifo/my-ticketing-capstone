import { randomUUID } from 'node:crypto';
import { DomainError } from '../domain/errors.js';
import { hashPassword, verifyPassword } from '../lib/password.js';
import { signToken } from '../lib/token.js';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = new Set(['attendee', 'organizer', 'staff']);
const DUMMY_HASH = `scrypt:${Buffer.alloc(16).toString('base64')}:${Buffer.alloc(64).toString('base64')}`;

function publicUser(user) {
  return { id: user.id, name: user.name, email: user.email, role: user.role };
}

function validateUserInput(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new DomainError('Signup details must be an object.', 'VALIDATION');
  }
  if (typeof input.name !== 'string' || input.name.trim() === '') {
    throw new DomainError('Name is required.', 'VALIDATION');
  }
  if (input.name.trim().length > 80) {
    throw new DomainError('Name must be no more than 80 characters.', 'VALIDATION');
  }
  if (typeof input.email !== 'string' || !EMAIL_PATTERN.test(input.email.trim())) {
    throw new DomainError('A valid email address is required.', 'VALIDATION');
  }
  if (
    typeof input.password !== 'string' ||
    input.password.length < 8 ||
    input.password.length > 200
  ) {
    throw new DomainError('Password must be between 8 and 200 characters.', 'VALIDATION');
  }
  const role = input.role ?? 'attendee';
  if (!ROLES.has(role)) {
    throw new DomainError('Role must be attendee, organizer, or staff.', 'VALIDATION');
  }
  return {
    name: input.name.trim(),
    email: input.email.trim().toLowerCase(),
    password: input.password,
    role,
  };
}

function isUniqueEmailError(error) {
  return error?.code === 'SQLITE_CONSTRAINT_UNIQUE' ||
    (typeof error?.message === 'string' && /UNIQUE constraint failed/i.test(error.message));
}

export function createAuthService({ repository, authSecret, now = Date.now }) {
  if (
    !repository ||
    typeof repository.insertUser !== 'function' ||
    typeof repository.findUserByEmail !== 'function' ||
    typeof repository.findUserById !== 'function'
  ) {
    throw new TypeError('An auth repository is required.');
  }
  if (typeof authSecret !== 'string' || authSecret.length < 16) {
    throw new TypeError('An auth secret of at least 16 characters is required.');
  }

  function makeToken(user) {
    return signToken({ sub: user.id, role: user.role }, authSecret, { now });
  }

  return {
    async signup(input) {
      const validated = validateUserInput(input);
      if (await repository.findUserByEmail(validated.email)) {
        throw new DomainError('An account with that email already exists.', 'EMAIL_TAKEN');
      }

      const user = {
        id: randomUUID(),
        name: validated.name,
        email: validated.email,
        role: validated.role,
        passwordHash: await hashPassword(validated.password),
      };
      try {
        await repository.insertUser(user);
      } catch (error) {
        if (isUniqueEmailError(error)) {
          throw new DomainError('An account with that email already exists.', 'EMAIL_TAKEN');
        }
        throw error;
      }
      return { token: makeToken(user), user: publicUser(user) };
    },

    async login(input) {
      if (
        input === null ||
        typeof input !== 'object' ||
        Array.isArray(input) ||
        typeof input.email !== 'string' ||
        typeof input.password !== 'string'
      ) {
        throw new DomainError('Email or password is incorrect.', 'INVALID_CREDENTIALS');
      }
      const email = input.email.trim().toLowerCase();
      const user = EMAIL_PATTERN.test(email) ? await repository.findUserByEmail(email) : null;
      const passwordMatches = await verifyPassword(
        input.password,
        user?.passwordHash ?? DUMMY_HASH,
      );
      if (!user || !passwordMatches) {
        throw new DomainError('Email or password is incorrect.', 'INVALID_CREDENTIALS');
      }
      return { token: makeToken(user), user: publicUser(user) };
    },

    async me(userId) {
      const user = await repository.findUserById(userId);
      if (!user) {
        throw new DomainError('User was not found.', 'NOT_FOUND');
      }
      return { user: publicUser(user) };
    },
  };
}
