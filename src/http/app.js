import { realpath, readFile, stat } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DomainError } from '../domain/errors.js';
import { createMemoryRepository } from '../repositories/memory.js';
import { createBookingService } from '../services/bookingService.js';
import { createEventService } from '../services/eventService.js';
import { createMockPaymentGateway } from '../lib/mockPaymentGateway.js';
import { systemClock } from '../lib/clock.js';
import { createSeatService } from '../services/seatService.js';
import { createWaitlistService } from '../services/waitlistService.js';
import { runMaintenance } from '../jobs/maintenance.js';
import { createAuthService } from '../services/authService.js';
import { createCheckinService } from '../services/checkinService.js';
import { createRateLimiter } from '../lib/rateLimit.js';
import { createGuards } from './guards.js';
import { applySecurityHeaders } from './securityHeaders.js';
import { Router } from './router.js';
import { registerApiRoutes } from './routes.js';

const DEFAULT_PUBLIC_DIRECTORY = fileURLToPath(new URL('../../public/', import.meta.url));
const MAX_JSON_BYTES = 1_048_576;
const CONTENT_TYPES = new Map([
  ['.css', 'text/css; charset=utf-8'],
  ['.html', 'text/html; charset=utf-8'],
  ['.ico', 'image/x-icon'],
  ['.jpeg', 'image/jpeg'],
  ['.jpg', 'image/jpeg'],
  ['.js', 'text/javascript; charset=utf-8'],
  ['.json', 'application/json; charset=utf-8'],
  ['.png', 'image/png'],
  ['.svg', 'image/svg+xml'],
  ['.txt', 'text/plain; charset=utf-8'],
]);

function sendJson(response, statusCode, value) {
  response.writeHead(statusCode, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(value));
}

function sendError(response, statusCode, code, message, details) {
  const error = { code, message };
  if (details && typeof details === 'object') {
    error.details = details;
  }
  sendJson(response, statusCode, { error });
}

function statusForError(error) {
  const statuses = {
    FORBIDDEN: 403,
    INVALID_TICKET: 400,
    EMAIL_TAKEN: 409,
    EVENT_STARTED: 409,
    NOT_SOLD_OUT: 409,
    ALREADY_ON_WAITLIST: 409,
    OFFER_EXPIRED: 410,
    INVALID_CREDENTIALS: 401,
    INVALID_JSON: 400,
    INVALID_PATH: 400,
    INVALID_STATE: 409,
    INVALID_TRANSITION: 409,
    BOOKING_EXPIRED: 410,
    NOT_FOUND: 404,
    WRONG_EVENT: 409,
    ALREADY_CHECKED_IN: 409,
    TICKET_CANCELLED: 409,
    NOT_PAID: 409,
    RATE_LIMITED: 429,
    PAYMENT_DECLINED: 402,
    REFUND_FAILED: 502,
    PAYLOAD_TOO_LARGE: 413,
    SOLD_OUT: 409,
    UNAUTHENTICATED: 401,
    VALIDATION: 400,
  };
  return statuses[error.code] ?? 400;
}

async function readJsonBody(request) {
  const contentType = request.headers['content-type'] ?? '';
  if (!contentType.toLowerCase().includes('application/json')) {
    return undefined;
  }

  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > MAX_JSON_BYTES) {
      throw new DomainError('JSON request body is too large.', 'PAYLOAD_TOO_LARGE');
    }
    chunks.push(chunk);
  }

  if (bytes === 0) {
    return undefined;
  }

  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new DomainError('Request body must contain valid JSON.', 'INVALID_JSON');
  }
}

async function serveStatic(response, publicDirectory, pathname, method) {
  let decodedPath;
  try {
    decodedPath = decodeURIComponent(pathname);
  } catch {
    sendError(response, 400, 'INVALID_PATH', 'Request path is invalid.');
    return;
  }
  if (decodedPath.includes('\0')) {
    sendError(response, 400, 'INVALID_PATH', 'Request path is invalid.');
    return;
  }

  const root = path.resolve(publicDirectory);
  const relativePath = decodedPath === '/' ? 'index.html' : decodedPath.replace(/^[/\\]+/, '');
  const target = path.resolve(root, relativePath);
  const relativeTarget = path.relative(root, target);
  if (
    relativeTarget === '..' ||
    relativeTarget.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relativeTarget)
  ) {
    sendError(response, 404, 'NOT_FOUND', 'Resource not found.');
    return;
  }

  try {
    const [realRoot, realTarget] = await Promise.all([realpath(root), realpath(target)]);
    const realRelativeTarget = path.relative(realRoot, realTarget);
    if (
      realRelativeTarget === '..' ||
      realRelativeTarget.startsWith(`..${path.sep}`) ||
      path.isAbsolute(realRelativeTarget)
    ) {
      sendError(response, 404, 'NOT_FOUND', 'Resource not found.');
      return;
    }

    const fileInfo = await stat(realTarget);
    if (!fileInfo.isFile()) {
      sendError(response, 404, 'NOT_FOUND', 'Resource not found.');
      return;
    }

    const contentType =
      CONTENT_TYPES.get(path.extname(realTarget).toLowerCase()) ?? 'application/octet-stream';
    const contents = method === 'HEAD' ? null : await readFile(realTarget);
    response.writeHead(200, {
      'content-length': fileInfo.size,
      'content-type': contentType,
      'x-content-type-options': 'nosniff',
    });
    response.end(contents);
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') {
      sendError(response, 404, 'NOT_FOUND', 'Resource not found.');
      return;
    }
    throw error;
  }
}

function createApplicationRouter(services, guards) {
  const router = new Router();
  router.add('GET', '/health', (_context) => ({
    statusCode: 200,
    body: { status: 'ok' },
  }));
  registerApiRoutes(router, services, guards);
  return router;
}

export function createApp({
  publicDirectory = DEFAULT_PUBLIC_DIRECTORY,
  repository = createMemoryRepository(),
  paymentGateway = createMockPaymentGateway(),
  authSecret = randomBytes(32).toString('base64url'),
  clock = systemClock,
  holdMinutes = 10,
  offerMinutes = 15,
  ticketSecret = randomBytes(32).toString('base64url'),
  rateLimits = {
    login: { max: 10, windowMs: 60000 },
    checkin: { max: 60, windowMs: 60000 },
  },
  now = Date.now,
} = {}) {
  if (typeof ticketSecret !== 'string' || ticketSecret.length < 16) {
    throw new TypeError('A ticket secret of at least 16 characters is required.');
  }
  if (ticketSecret === authSecret) {
    throw new TypeError('Ticket and auth secrets must be different.');
  }
  const guards = createGuards({ authSecret, now });
  const loginLimiter = createRateLimiter({ ...rateLimits.login, now });
  const checkinLimiter = createRateLimiter({ ...rateLimits.checkin, now });
  const seatService = createSeatService({ repository, clock, offerMinutes });
  const bookingService = createBookingService(repository, paymentGateway, {
    clock,
    holdMinutes,
    seatService,
    ticketSecret,
  });
  const waitlistService = createWaitlistService({
    repository,
    seatService,
    bookingService,
    clock,
  });
  const services = {
    eventService: createEventService(repository, { clock }),
    bookingService,
    waitlistService,
    checkinService: createCheckinService({ repository, ticketSecret, clock }),
    authService: createAuthService({ repository, authSecret, now }),
  };
  const router = createApplicationRouter(services, guards);

  const app = async function app(request, response) {
    applySecurityHeaders(response);
    try {
      const requestUrl = new URL(request.url, 'http://localhost');
      if (request.method === 'POST' && requestUrl.pathname === '/api/auth/login') {
        loginLimiter.hit(request.socket.remoteAddress ?? 'unknown');
      } else if (request.method === 'POST' && requestUrl.pathname === '/api/checkin') {
        checkinLimiter.hit(request.socket.remoteAddress ?? 'unknown');
      }
      const body = await readJsonBody(request);
      const route = router.match(request.method, requestUrl.pathname);
      if (route) {
        const result = await route.handler({
          request,
          params: route.params,
          query: requestUrl.searchParams,
          body,
        });
        sendJson(response, result.statusCode ?? 200, result.body);
        return;
      }

      if (requestUrl.pathname === '/api' || requestUrl.pathname.startsWith('/api/')) {
        sendError(response, 404, 'NOT_FOUND', 'API route not found.');
        return;
      }

      if (request.method !== 'GET' && request.method !== 'HEAD') {
        sendError(response, 404, 'NOT_FOUND', 'Resource not found.');
        return;
      }
      await serveStatic(response, publicDirectory, requestUrl.pathname, request.method);
    } catch (error) {
      if (error instanceof DomainError) {
        if (error.retryAfterSeconds !== undefined) {
          response.setHeader('Retry-After', String(error.retryAfterSeconds));
        }
        sendError(response, statusForError(error), error.code, error.message, error.details);
        return;
      }
      console.error(error);
      sendError(response, 500, 'INTERNAL_ERROR', 'Internal server error.');
    }
  };
  app.runMaintenance = () => runMaintenance({
    repository,
    bookingService,
    seatService,
    clock,
  });
  return app;
}

export function createHttpServer(options) {
  const app = createApp(options);
  const server = createServer(app);
  server.runMaintenance = app.runMaintenance;
  return server;
}
