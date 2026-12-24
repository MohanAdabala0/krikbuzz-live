/** Small values kept in the browser. If storage is full or switched off, the app carries on without it. */
export function load<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(`krikbuzz:${key}`);
    return raw === null ? null : (JSON.parse(raw) as T);
  } catch {
    return null;
  }
}

export function save(key: string, value: unknown): void {
  try {
    if (value === null) localStorage.removeItem(`krikbuzz:${key}`);
    else localStorage.setItem(`krikbuzz:${key}`, JSON.stringify(value));
  } catch { /* nothing useful to do */ }
}
