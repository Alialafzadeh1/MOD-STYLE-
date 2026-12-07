/**
 * Safe runtime bridge for Capacitor Android & PWA standalone detection.
 * Operates cleanly in standard web browsers without requiring native plugins at bundle time.
 */

interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  getPlatform?: () => string;
  Plugins?: {
    App?: {
      addListener?: (
        event: 'appUrlOpen',
        cb: (data: { url: string }) => void,
      ) => Promise<{ remove: () => void }>;
    };
    StatusBar?: {
      setBackgroundColor?: (opts: { color: string }) => Promise<void>;
    };
  };
}

function getCap(): CapacitorGlobal | null {
  if (typeof window === 'undefined') return null;
  return (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor ?? null;
}

export function isNativeAndroid(): boolean {
  const cap = getCap();
  return Boolean(cap?.isNativePlatform?.() && cap.getPlatform?.() === 'android');
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    Boolean((window.navigator as unknown as { standalone?: boolean }).standalone)
  );
}

/**
 * Registers Android deep-link handling (modstyle://booking, modstyle://dashboard, https://.../booking).
 */
export function registerDeepLinkHandler(onPath: (pathname: string) => void): () => void {
  const cap = getCap();
  if (!cap?.Plugins?.App?.addListener) return () => undefined;

  let removeFn: (() => void) | null = null;
  cap.Plugins.App.addListener('appUrlOpen', ({ url }) => {
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'modstyle:') {
        onPath(`/${parsed.host}${parsed.pathname}`.replace(/\/+$/, '') || '/app');
      } else {
        onPath(parsed.pathname || '/app');
      }
    } catch {
      // ignore malformed URL
    }
  })
    .then((handle) => {
      removeFn = handle.remove;
    })
    .catch(() => undefined);

  return () => {
    removeFn?.();
  };
}

export function registerServiceWorker() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
  if (isNativeAndroid()) return;
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  });
}
