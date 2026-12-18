/**
 * Session-first BYOK API key management for OpenRouter.
 * Stores keys in sessionStorage for the active browser session by default,
 * with optional opt-in persistence in localStorage. Never logs or exports keys.
 */

const SESSION_STORAGE_KEY = 'vnodes.openrouter.apiKey.session';
const LOCAL_STORAGE_KEY = 'vnodes.openrouter.apiKey.local';

function getStorage(kind) {
  try {
    if (typeof window === 'undefined') return null;
    return kind === 'local' ? window.localStorage : window.sessionStorage;
  } catch {
    return null;
  }
}

/**
 * Retrieve the currently saved OpenRouter API key and where it is stored.
 * @returns {{ apiKey: string, storageMode: 'session' | 'local' | 'none' }}
 */
export function getStoredApiKey() {
  const sessionStore = getStorage('session');
  const sessionKey = sessionStore?.getItem(SESSION_STORAGE_KEY)?.trim() || '';
  if (sessionKey) {
    return { apiKey: sessionKey, storageMode: 'session' };
  }

  const localStore = getStorage('local');
  const localKey = localStore?.getItem(LOCAL_STORAGE_KEY)?.trim() || '';
  if (localKey) {
    return { apiKey: localKey, storageMode: 'local' };
  }

  return { apiKey: '', storageMode: 'none' };
}

/**
 * Persist an OpenRouter API key for the current session or across browser sessions.
 * @param {string} rawKey
 * @param {{ rememberInBrowser?: boolean }} [options]
 * @returns {{ apiKey: string, storageMode: 'session' | 'local' | 'none' }}
 */
export function saveApiKey(rawKey, { rememberInBrowser = false } = {}) {
  const apiKey = String(rawKey || '').trim();
  const sessionStore = getStorage('session');
  const localStore = getStorage('local');

  if (!apiKey) {
    clearApiKey();
    return { apiKey: '', storageMode: 'none' };
  }

  if (rememberInBrowser) {
    localStore?.setItem(LOCAL_STORAGE_KEY, apiKey);
    sessionStore?.removeItem(SESSION_STORAGE_KEY);
    return { apiKey, storageMode: 'local' };
  }

  sessionStore?.setItem(SESSION_STORAGE_KEY, apiKey);
  localStore?.removeItem(LOCAL_STORAGE_KEY);
  return { apiKey, storageMode: 'session' };
}

/**
 * Remove any stored OpenRouter API key from both session and local storage.
 */
export function clearApiKey() {
  getStorage('session')?.removeItem(SESSION_STORAGE_KEY);
  getStorage('local')?.removeItem(LOCAL_STORAGE_KEY);
}

/**
 * Format a redacted representation for UI badges without exposing the full secret.
 * @param {string} apiKey
 * @returns {string}
 */
export function maskApiKey(apiKey) {
  const key = String(apiKey || '').trim();
  if (!key) return '';
  if (key.length <= 12) return '****' + key.slice(-4);
  return `${key.slice(0, 8)}...${key.slice(-4)}`;
}
