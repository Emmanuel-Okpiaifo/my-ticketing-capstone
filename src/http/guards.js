import { DomainError } from '../domain/errors.js';
import { verifyToken } from '../lib/token.js';

export function createGuards({ authSecret, now = Date.now }) {
  if (typeof authSecret !== 'string' || authSecret.length < 16) {
    throw new TypeError('An auth secret of at least 16 characters is required.');
  }

  function optionalUser(request) {
    const authorization = request.headers.authorization;
    if (typeof authorization !== 'string') {
      return null;
    }
    const match = /^Bearer ([^\s]+)$/i.exec(authorization);
    if (!match) {
      return null;
    }
    const claims = verifyToken(match[1], authSecret, { now });
    if (
      !claims ||
      typeof claims.sub !== 'string' ||
      claims.sub.trim() === '' ||
      typeof claims.role !== 'string'
    ) {
      return null;
    }
    return { id: claims.sub, role: claims.role };
  }

  function requireUser(request) {
    const user = optionalUser(request);
    if (!user) {
      throw new DomainError('Log in first.', 'UNAUTHENTICATED');
    }
    return user;
  }

  function requireRole(request, ...roles) {
    const user = requireUser(request);
    if (!roles.includes(user.role)) {
      throw new DomainError('You are not allowed to perform this action.', 'FORBIDDEN');
    }
    return user;
  }

  return { optionalUser, requireUser, requireRole };
}
