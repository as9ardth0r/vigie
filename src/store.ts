// Stockage local (IndexedDB) : les factures ne quittent jamais le navigateur.
import type { StoredInvoice, Decisions } from './analyze';

const DB = 'vigie', STORE = 'kv';
function open(): Promise<IDBDatabase> {
  return new Promise((ok, ko) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => ok(req.result);
    req.onerror = () => ko(req.error);
  });
}
async function get<T>(key: string, fallback: T): Promise<T> {
  const db = await open();
  return new Promise((ok) => {
    const r = db.transaction(STORE).objectStore(STORE).get(key);
    r.onsuccess = () => ok((r.result as T) ?? fallback);
    r.onerror = () => ok(fallback);
  });
}
async function set(key: string, value: unknown) {
  const db = await open();
  return new Promise<void>((ok, ko) => {
    const tx = db.transaction(STORE, 'readwrite');
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => ok();
    tx.onerror = () => ko(tx.error);
  });
}

export interface State { invoices: StoredInvoice[]; decisions: Decisions }
export const emptyDecisions = (): Decisions => ({ trustedIbans: {}, dismissed: {} });

export async function load(): Promise<State> {
  try {
    return { invoices: await get('invoices', [] as StoredInvoice[]), decisions: await get('decisions', emptyDecisions()) };
  } catch {
    return { invoices: [], decisions: emptyDecisions() }; // navigation privée sans IndexedDB : mode mémoire
  }
}
export async function save(s: State) {
  try { await set('invoices', s.invoices); await set('decisions', s.decisions); } catch { /* mode mémoire */ }
}
