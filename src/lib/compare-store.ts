// Client-side compare list. IDs live in localStorage under the existing
// 'corenix_compare' key; every change fires an event so cards, the
// product page and the compare tray stay in sync without a reload.

export const COMPARE_KEY = 'corenix_compare';
export const COMPARE_EVENT = 'corenix:compare-changed';
export const COMPARE_MAX = 4;

export function getCompareIds(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(COMPARE_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    return [...new Set(saved.map(Number).filter((n) => Number.isInteger(n) && n > 0))].slice(0, COMPARE_MAX);
  } catch {
    return [];
  }
}

function save(ids: number[]) {
  try {
    localStorage.setItem(COMPARE_KEY, JSON.stringify(ids));
  } catch {}
  window.dispatchEvent(new CustomEvent(COMPARE_EVENT, { detail: ids }));
}

/** Toggle one product. `full` = list already holds COMPARE_MAX others. */
export function toggleCompare(id: number): { ids: number[]; added: boolean; full: boolean } {
  const ids = getCompareIds();
  if (ids.includes(id)) {
    const next = ids.filter((x) => x !== id);
    save(next);
    return { ids: next, added: false, full: false };
  }
  if (ids.length >= COMPARE_MAX) return { ids, added: false, full: true };
  const next = [...ids, id];
  save(next);
  return { ids: next, added: true, full: false };
}

export function removeFromCompare(id: number): number[] {
  const next = getCompareIds().filter((x) => x !== id);
  save(next);
  return next;
}

export function clearCompare() {
  save([]);
}

export function onCompareChanged(handler: (ids: number[]) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<number[]>).detail ?? getCompareIds());
  const storage = (e: StorageEvent) => {
    if (e.key === COMPARE_KEY) handler(getCompareIds());
  };
  window.addEventListener(COMPARE_EVENT, listener);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(COMPARE_EVENT, listener);
    window.removeEventListener('storage', storage);
  };
}
