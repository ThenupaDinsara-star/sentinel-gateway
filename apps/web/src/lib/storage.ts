/**
 * Safe storage adapter wrapping window.localStorage with an in-memory Map fallback
 * so sandboxed iframes, private browsing, or SecurityError never crash the UI.
 */

const memoryStore = new Map<string, string>();

function getNativeStorage(): Storage | null {
  if (typeof window === 'undefined') return null;
  try {
    const ls = window.localStorage;
    const probeKey = '__sentinel_probe__';
    ls.setItem(probeKey, '1');
    ls.removeItem(probeKey);
    return ls;
  } catch {
    return null;
  }
}

export const safeStorage = {
  getItem(key: string): string | null {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const val = window.localStorage.getItem(key);
        if (val !== null) return val;
      }
    } catch {
      // Fall through to in-memory fallback
    }
    return memoryStore.get(key) ?? null;
  },

  setItem(key: string, value: string): void {
    memoryStore.set(key, value);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(key, value);
      }
    } catch {
      // Retained in memory fallback
    }
  },

  removeItem(key: string): void {
    memoryStore.delete(key);
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.removeItem(key);
      }
    } catch {
      // Cleared from memory fallback
    }
  },

  isPersistent(): boolean {
    return getNativeStorage() !== null;
  },
};

export const STORAGE_KEYS = {
  theme: 'sentinel_theme',
  locale: 'sentinel_locale',
  apiBase: 'sentinel_api_base_url',
  tenantId: 'sentinel_tenant_id',
} as const;
