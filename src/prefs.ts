const STORAGE_PREFIX = "agent-inception.";

export function pref(key: string): string | null {
  try {
    return localStorage.getItem(STORAGE_PREFIX + key);
  } catch {
    return null;
  }
}

export function setPref(key: string, value: string | null): boolean {
  try {
    if (value === null) localStorage.removeItem(STORAGE_PREFIX + key);
    else localStorage.setItem(STORAGE_PREFIX + key, value);
    return localStorage.getItem(STORAGE_PREFIX + key) === value;
  } catch {
    return false;
  }
}
