// Offline caching belongs to the built app. In development, a worker can
// cache Vite's transformed modules and make hot reload fail across restarts.
if ("serviceWorker" in navigator) {
  if (import.meta.env.PROD) {
    window.addEventListener("load", () => {
      navigator.serviceWorker.register("/sw.js").catch(() => {
        /* offline support unavailable (e.g. served over plain http) */
      });
    });
  } else {
    window.addEventListener("load", () => {
      navigator.serviceWorker.getRegistrations().then((registrations) =>
        Promise.all(registrations.map((registration) => registration.unregister())),
      ).catch(() => {
        /* service worker cleanup is best effort during development */
      });
    });
  }
}
