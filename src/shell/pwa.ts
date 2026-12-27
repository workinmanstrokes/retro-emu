// Registers the offline service worker (public/sw.js). Production builds only: in dev a cached shell would hide edits.
export function registerServiceWorker(): void {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  addEventListener('load', () => {
    // Relative to the page, so it works under a sub-path such as /retro-emu/. A failure only costs offline use.
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch(() => {});
  });
}
