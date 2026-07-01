/**
 * Browser/OS push notifications — fired when a streamed assistant response
 * finishes, so the user finds out even if they've tabbed away (matches
 * Claude/ChatGPT behavior). Gated on the user's "Enable notifications"
 * setting and on the tab not currently being focused.
 */

export function isNotificationSupported() {
  return typeof window !== 'undefined' && 'Notification' in window;
}

export async function requestNotificationPermission() {
  if (!isNotificationSupported()) return 'unsupported';
  if (Notification.permission === 'default') {
    return Notification.permission = await Notification.requestPermission();
  }
  return Notification.permission;
}

/**
 * Fires a notification for a completed assistant response, but only when:
 *  - the browser supports and has granted Notification permission
 *  - the user has notifications enabled in Settings
 *  - the tab is not currently focused/visible (no point interrupting active viewing)
 */
export function notifyResponseReady({ title = 'Doc AI Workspace', body, notificationsEnabled = true }) {
  if (!notificationsEnabled) return;
  if (!isNotificationSupported()) return;
  if (Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;

  try {
    const n = new Notification(title, {
      body: body?.slice(0, 200) || 'Your answer is ready.',
      icon: '/vite.svg',
      tag: 'doc-ai-response',
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Notification constructor can throw in some contexts (e.g. service worker required) — ignore.
  }
}
