let toastRegion;
const activeToastDismissers = new Set();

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

export function animateEntrance(element) {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    return;
  }
  element.classList.remove('animate-enter');
  void element.offsetWidth;
  element.classList.add('animate-enter');
}

export function showToast(message, type = 'success') {
  if (typeof message !== 'string' || message.trim() === '') {
    throw new TypeError('A toast message is required.');
  }
  if (type !== 'success' && type !== 'error') {
    throw new TypeError('Toast type must be success or error.');
  }

  if (!toastRegion || !document.body.contains(toastRegion)) {
    toastRegion = el('div', {
      className: 'toast-region',
      role: 'region',
      'aria-label': 'Notifications',
      'aria-live': 'off',
    });
    document.body.append(toastRegion);
  }

  let dismissTimer;
  let exiting = false;
  const dismiss = () => {
    if (exiting) return;
    exiting = true;
    activeToastDismissers.delete(dismiss);
    clearTimeout(dismissTimer);
    toast.classList.add('toast-exit');
    setTimeout(() => toast.remove(), 180);
  };
  const isError = type === 'error';
  const toast = el('div', {
    className: `toast toast-${type}`,
    role: isError ? 'alert' : 'status',
    'aria-live': isError ? 'assertive' : 'polite',
    'aria-atomic': 'true',
  }, [
    el('span', { className: 'toast-icon', 'aria-hidden': 'true' }, isError ? '!' : '✓'),
    el('p', { className: 'toast-message' }, message),
    el('button', {
      className: 'toast-dismiss',
      type: 'button',
      'aria-label': 'Dismiss notification',
      on: { click: dismiss },
    }, '×'),
  ]);
  const pauseDismissal = () => clearTimeout(dismissTimer);
  const resumeDismissal = () => {
    clearTimeout(dismissTimer);
    dismissTimer = setTimeout(dismiss, isError ? 8000 : 5500);
  };
  toast.addEventListener('mouseenter', pauseDismissal);
  toast.addEventListener('mouseleave', resumeDismissal);
  toast.addEventListener('focusin', pauseDismissal);
  toast.addEventListener('focusout', (event) => {
    if (!toast.contains(event.relatedTarget)) resumeDismissal();
  });
  activeToastDismissers.add(dismiss);
  toastRegion.append(toast);
  resumeDismissal();
}

export function dismissToasts() {
  for (const dismiss of [...activeToastDismissers]) {
    dismiss();
  }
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
