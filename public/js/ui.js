export function el(tag, props = {}, children = []) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (key === 'on' && value && typeof value === 'object') {
      for (const [eventName, listener] of Object.entries(value)) {
        node.addEventListener(eventName, listener);
      }
    } else if (key === 'className') {
      node.className = value;
    } else if (key === 'textContent') {
      node.textContent = value;
    } else if (key === 'dataset' && value && typeof value === 'object') {
      Object.assign(node.dataset, value);
    } else if (key in node && !key.startsWith('aria-') && key !== 'role') {
      node[key] = value;
    } else if (value !== false && value !== null && value !== undefined) {
      node.setAttribute(key, value === true ? '' : String(value));
    }
  }

  const childList = Array.isArray(children) ? children : [children];
  for (const child of childList) {
    if (child === null || child === undefined || child === false) {
      continue;
    }
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

export function formatMoney(priceCents) {
  if (!Number.isSafeInteger(priceCents) || priceCents < 0) {
    throw new TypeError('Price must be a non-negative whole number of cents.');
  }
  const naira = Math.floor(priceCents / 100);
  const cents = priceCents % 100;
  const wholePart = new Intl.NumberFormat('en-NG', { maximumFractionDigits: 0 }).format(naira);
  return cents === 0
    ? `₦${wholePart}`
    : `₦${wholePart}.${String(cents).padStart(2, '0')}`;
}

export function formatDate(dateString) {
  const date = new Date(dateString);
  if (Number.isNaN(date.getTime())) {
    throw new TypeError('Date must be a valid ISO date string.');
  }
  return new Intl.DateTimeFormat('en-NG', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date);
}

export function formatCountdown(holdUntil, now = Date.now()) {
  const endTime = typeof holdUntil === 'number' ? holdUntil : Date.parse(holdUntil);
  if (!Number.isFinite(endTime) || !Number.isFinite(now)) {
    throw new TypeError('Countdown needs a valid end time.');
  }
  const secondsLeft = Math.max(0, Math.ceil((endTime - now) / 1000));
  const minutes = Math.floor(secondsLeft / 60);
  const seconds = secondsLeft % 60;
  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}

export function eventArtClass(city) {
  const classes = {
    Abuja: 'event-art-blue',
    Enugu: 'event-art-green',
    Ibadan: 'event-art-lilac',
    Lagos: 'event-art-orange',
    'Port Harcourt': 'event-art-pink',
  };
  return classes[city] ?? 'event-art-green';
}
