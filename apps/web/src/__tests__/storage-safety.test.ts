import { afterEach, describe, expect, it } from 'vitest';
import { safeStorage } from '../lib/storage';

const originalWindow = (globalThis as { window?: unknown }).window;

function makeSecurityError(): Error {
  const err = new Error('The operation is insecure.');
  err.name = 'SecurityError';
  return err;
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window;
  } else {
    (globalThis as { window?: unknown }).window = originalWindow;
  }
  safeStorage.removeItem('__test_key__');
});

describe('safeStorage SecurityError fallback', () => {
  it('falls back cleanly to in-memory Map when localStorage throws SecurityError', () => {
    const throwingStorage = {
      getItem: () => {
        throw makeSecurityError();
      },
      setItem: () => {
        throw makeSecurityError();
      },
      removeItem: () => {
        throw makeSecurityError();
      },
    };
    Object.defineProperty(globalThis, 'window', {
      value: { localStorage: throwingStorage },
      configurable: true,
      writable: true,
    });

    expect(safeStorage.isPersistent()).toBe(false);
    expect(() => safeStorage.setItem('__test_key__', 'dark')).not.toThrow();
    expect(safeStorage.getItem('__test_key__')).toBe('dark');
    expect(() => safeStorage.removeItem('__test_key__')).not.toThrow();
    expect(safeStorage.getItem('__test_key__')).toBeNull();
  });

  it('survives window.localStorage getter itself throwing SecurityError', () => {
    const badWindow = {};
    Object.defineProperty(badWindow, 'localStorage', {
      get() {
        throw makeSecurityError();
      },
    });
    Object.defineProperty(globalThis, 'window', {
      value: badWindow,
      configurable: true,
      writable: true,
    });

    expect(safeStorage.isPersistent()).toBe(false);
    expect(() => safeStorage.setItem('__test_key__', 'ar')).not.toThrow();
    expect(safeStorage.getItem('__test_key__')).toBe('ar');
  });
});
