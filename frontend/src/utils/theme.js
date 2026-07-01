/**
 * Applies the user's theme ('light' | 'dark' | 'default') and accent color
 * to <html> so CSS variables/dark-mode rules in index.css take effect immediately —
 * both on app boot (from saved prefs) and live while previewing in Settings.
 */
const MEDIA_DARK = window.matchMedia?.('(prefers-color-scheme: dark)');

export function applyTheme(theme, accent) {
  const root = document.documentElement;

  const resolvedDark = theme === 'dark' || (theme === 'default' && MEDIA_DARK?.matches);
  root.classList.toggle('dark', !!resolvedDark);
  root.setAttribute('data-theme', theme || 'default');

  if (accent && accent !== 'default') {
    root.setAttribute('data-accent', accent);
  } else {
    root.removeAttribute('data-accent');
  }
}

/** Re-applies the 'default' (system) theme when the OS preference changes. */
export function watchSystemTheme(getTheme) {
  if (!MEDIA_DARK) return () => {};
  const handler = () => {
    if (getTheme() === 'default') {
      document.documentElement.classList.toggle('dark', MEDIA_DARK.matches);
    }
  };
  MEDIA_DARK.addEventListener('change', handler);
  return () => MEDIA_DARK.removeEventListener('change', handler);
}
