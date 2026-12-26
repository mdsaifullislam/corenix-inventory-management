// Client-side wishlist. IDs live in localStorage under the existing
// 'corenix_wishlist' key (cards/product page already wrote there);
// every change fires an event so cards, the product page, the navbar
// heart badge and the /wishlist page stay in sync without a reload.

export const WISHLIST_KEY = 'corenix_wishlist';
export const WISHLIST_EVENT = 'corenix:wishlist-changed';

export function getWishlistIds(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(WISHLIST_KEY) || '[]');
    if (!Array.isArray(saved)) return [];
    return [...new Set(saved.map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  } catch {
    return [];
  }
}

function save(ids: number[]) {
  try {
    localStorage.setItem(WISHLIST_KEY, JSON.stringify(ids));
  } catch {}
  window.dispatchEvent(new CustomEvent(WISHLIST_EVENT, { detail: ids }));
}

/** Toggle one product; returns the new list and whether it was added. */
export function toggleWishlist(id: number): { ids: number[]; added: boolean } {
  const ids = getWishlistIds();
  if (ids.includes(id)) {
    const next = ids.filter((x) => x !== id);
    save(next);
    return { ids: next, added: false };
  }
  const next = [...ids, id];
  save(next);
  return { ids: next, added: true };
}

export function removeFromWishlist(id: number): number[] {
  const next = getWishlistIds().filter((x) => x !== id);
  save(next);
  return next;
}

export function clearWishlist() {
  save([]);
}

export function onWishlistChanged(handler: (ids: number[]) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<number[]>).detail ?? getWishlistIds());
  const storage = (e: StorageEvent) => {
    if (e.key === WISHLIST_KEY) handler(getWishlistIds());
  };
  window.addEventListener(WISHLIST_EVENT, listener);
  window.addEventListener('storage', storage);
  return () => {
    window.removeEventListener(WISHLIST_EVENT, listener);
    window.removeEventListener('storage', storage);
  };
}
