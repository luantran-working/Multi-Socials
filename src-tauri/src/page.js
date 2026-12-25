// Runs in every account page before the page's own scripts.
(() => {
  if (!window.Notification) return;

  // WebView2 never delivers push messages, and tells the app only about
  // notifications made with the constructor. Without this, sites hand their
  // notifications to a service worker, where they get lost.
  delete window.PushManager;
  const worker = window.ServiceWorkerRegistration?.prototype;
  if (worker) {
    worker.showNotification = async (title, options) => {
      // The constructor refuses buttons.
      const { actions, ...rest } = options ?? {};
      new Notification(title, rest);
    };
  }

  // Discord keeps desktop notifications off in browsers until asked. Turned on
  // once per account, so switching them off in Discord afterwards sticks.
  if (/(^|\.)discord\.com$/.test(location.hostname)) {
    try {
      const done = "multi-socials-notifications";
      if (!localStorage.getItem(done)) {
        const saved = JSON.parse(localStorage.getItem("notifications")) ?? { _state: {}, _version: 1 };
        (saved._state ?? saved).desktopType = "ALL";
        localStorage.setItem("notifications", JSON.stringify(saved));
        localStorage.setItem(done, "1");
      }
    } catch {
      // Discord's own setting still works.
    }
  }
})();
