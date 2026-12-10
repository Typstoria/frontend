import { readonly, ref } from 'vue';

type Theme = 'system' | 'light' | 'dark';
const storageKey = 'typstoria.theme';
const preference = ref<Theme>('system');
let storage: Storage | undefined;

export const theme = readonly(preference);

function readTheme(value: string | null | undefined): Theme {
  return value === 'light' || value === 'dark' ? value : 'system';
}

function syncBrowserColor() {
  const meta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
  if (meta) meta.content = getComputedStyle(document.body).backgroundColor;
}

function applyTheme(value: Theme) {
  preference.value = value;
  const root = document.documentElement;
  if (value === 'system') delete root.dataset.theme;
  else root.dataset.theme = value;
  syncBrowserColor();
}

export function initializeTheme() {
  let saved: string | null | undefined;
  try {
    storage = window.localStorage;
    saved = storage.getItem(storageKey);
  } catch {
    // System appearance applies when local storage is unavailable.
  }
  applyTheme(readTheme(saved));

  const systemTheme = window.matchMedia('(prefers-color-scheme: dark)');
  systemTheme.addEventListener('change', () => {
    if (preference.value === 'system') syncBrowserColor();
  });
  window.addEventListener('storage', (event) => {
    if (event.storageArea === storage && (event.key === null || event.key === storageKey))
      applyTheme(readTheme(event.newValue));
  });
}

export function setTheme(value: Theme) {
  applyTheme(value);
  try {
    if (value === 'system') storage?.removeItem(storageKey);
    else storage?.setItem(storageKey, value);
  } catch {
    // Keep the selected theme for this page when storage is unavailable.
  }
}
