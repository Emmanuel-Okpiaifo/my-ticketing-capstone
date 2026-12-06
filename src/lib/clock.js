export const MINUTE = 60 * 1000;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;

export const systemClock = () => new Date();

export function createFakeClock(startIso) {
  let timestamp = parseTimestamp(startIso);

  function clock() {
    return new Date(timestamp);
  }

  clock.set = (iso) => {
    timestamp = parseTimestamp(iso);
    return clock();
  };
  clock.advance = (milliseconds) => {
    if (!Number.isFinite(milliseconds)) {
      throw new TypeError('Clock advance must be a finite number of milliseconds.');
    }
    timestamp += milliseconds;
    return clock();
  };
  return clock;
}

function parseTimestamp(iso) {
  if (typeof iso !== 'string') {
    throw new TypeError('Clock time must be an ISO date string.');
  }
  const timestamp = Date.parse(iso);
  if (!Number.isFinite(timestamp)) {
    throw new TypeError('Clock time must be a valid ISO date string.');
  }
  return timestamp;
}
