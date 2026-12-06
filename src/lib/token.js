import { createHmac, timingSafeEqual } from 'node:crypto';

function assertSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 16) {
    throw new TypeError('Token secret must be a string of at least 16 characters.');
  }
}

function encodeJson(value) {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

function decodeBase64Url(value) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9_-]+$/.test(value)) {
    return null;
  }
  const decoded = Buffer.from(value, 'base64url');
  return decoded.toString('base64url') === value ? decoded : null;
}

export function signToken(claims, secret, {
  expiresInSeconds = 28800,
  now = Date.now,
} = {}) {
  assertSecret(secret);
  if (
    claims === null ||
    typeof claims !== 'object' ||
    Array.isArray(claims) ||
    !Number.isSafeInteger(expiresInSeconds) ||
    expiresInSeconds <= 0 ||
    typeof now !== 'function'
  ) {
    throw new TypeError('Token claims, expiry, or clock are invalid.');
  }
  const issuedAt = Math.floor(now() / 1000);
  const header = encodeJson({ alg: 'HS256', typ: 'JWT' });
  const payload = encodeJson({
    ...claims,
    iat: issuedAt,
    exp: issuedAt + expiresInSeconds,
  });
  const content = `${header}.${payload}`;
  const signature = createHmac('sha256', secret).update(content).digest('base64url');
  return `${content}.${signature}`;
}

export function verifyToken(token, secret, { now = Date.now } = {}) {
  assertSecret(secret);
  if (typeof now !== 'function' || typeof token !== 'string') {
    return null;
  }
  const parts = token.split('.');
  if (parts.length !== 3) {
    return null;
  }

  const headerBytes = decodeBase64Url(parts[0]);
  const payloadBytes = decodeBase64Url(parts[1]);
  const signature = decodeBase64Url(parts[2]);
  if (!headerBytes || !payloadBytes || !signature) {
    return null;
  }

  let header;
  let claims;
  try {
    header = JSON.parse(headerBytes.toString('utf8'));
    claims = JSON.parse(payloadBytes.toString('utf8'));
  } catch {
    return null;
  }
  if (header?.alg !== 'HS256' || claims === null || typeof claims !== 'object' || Array.isArray(claims)) {
    return null;
  }

  const expected = createHmac('sha256', secret)
    .update(`${parts[0]}.${parts[1]}`)
    .digest();
  if (signature.length !== expected.length || !timingSafeEqual(signature, expected)) {
    return null;
  }
  if (!Number.isFinite(claims.exp) || claims.exp <= Math.floor(now() / 1000)) {
    return null;
  }
  return claims;
}
