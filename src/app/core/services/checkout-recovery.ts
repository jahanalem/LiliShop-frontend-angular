// Registered purchase correlation only. These values never authorize access.
// Do not persist a quote, basket capability, address, email, secret or form snapshot.
export interface Recovery {
  requestKey: string | null;
  checkoutId: string | null;
  quoted: boolean;
}

const legacy = 'lilishop.checkout.v1:';
const current = 'lilishop.checkout.v2:';
const pending = current + 'pending:';
const guid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
export const correlationId = (id: unknown): id is string =>
  typeof id === 'string' && guid.test(id) && id !== '00000000-0000-0000-0000-000000000000';

export function recoveryKey(owner: number): string {
  if (!Number.isSafeInteger(owner) || owner <= 0) throw new Error('Authentication required');
  return current + owner;
}

function parse(raw: string): any {
  try { return JSON.parse(raw); } catch { return null; }
}

function minimize(raw: string, old: boolean): Recovery {
  const value = parse(raw);
  const input = old && typeof value?.fingerprint === 'string' ? parse(value.fingerprint) : null;
  return {
    requestKey: correlationId(value?.requestKey) ? value.requestKey : null,
    checkoutId: correlationId(value?.checkoutId) ? value.checkoutId : null,
    // An unknown draft may already have reached the quoted endpoint.
    quoted: old && input?.shipToAddress ? !!input.shippingQuote : value?.quoted !== false,
  };
}

export function readRecovery(key: string): Recovery | null {
  const raw = localStorage.getItem(key);
  if (raw === null) return null;
  const record = minimize(raw, false);
  const clean = JSON.stringify(record);
  if (raw !== clean && localStorage.getItem(key) === raw) localStorage.setItem(key, clean);
  return record;
}

export function writeRecovery(key: string, record: Recovery): void {
  if (!correlationId(record.requestKey) || (record.checkoutId !== null && !correlationId(record.checkoutId)))
    throw new Error('Invalid checkout correlation');
  localStorage.setItem(key, JSON.stringify({
    requestKey: record.requestKey, checkoutId: record.checkoutId, quoted: record.quoted === true
  }));
}

// Snapshot keys before migrating records. Storage can change during enumeration.
function keys(storage: Storage): string[] {
  return Array.from({length: storage.length}, (_, index) => storage.key(index))
    .filter((key): key is string => key !== null);
}

// Email fallback keys from early clients have no trusted account number. Keep
// their opaque identity separately until an owner-scoped lookup proves the match.
export function unassignedRecoveries(): string[] {
  return keys(localStorage).filter(key => key.startsWith(pending));
}

function sanitize(storage: Storage): void {
  for (const key of keys(storage)) {
    const old = key.startsWith(legacy);
    if (!old && !key.startsWith(current)) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    const record = minimize(raw, old);
    const suffix = key.slice(old ? legacy.length : current.length);
    const owner = /^[1-9]\d{0,9}$/.test(suffix) ? current + suffix : null;
    const id = record.requestKey ?? record.checkoutId;
    let destination = owner ?? (id ? pending + id : null);
    if (old && destination && storage.getItem(destination) !== null) {
      const newer = readRecovery(destination);
      if (newer && id && newer.requestKey !== record.requestKey && newer.checkoutId !== id)
        destination = pending + id;
      else if (newer?.checkoutId || !record.checkoutId) destination = null;
    }
    const clean = JSON.stringify(record);
    if (storage.getItem(key) !== raw) continue;
    if (destination && storage.getItem(destination) !== clean) {
      // Scrub the large legacy value first so migration also works at quota.
      if (old && raw.length > clean.length) storage.setItem(key, clean);
      storage.setItem(destination, clean);
    }
    if (key !== destination) storage.removeItem(key);
  }
}

export function sanitizeRegisteredCheckouts(): void {
  // All supported registered records were written to localStorage. Never touch
  // payment-return session state, guest grants, account credentials or preferences.
  try { sanitize(localStorage); } catch { /* Storage restrictions must not prevent logout. */ }
}
