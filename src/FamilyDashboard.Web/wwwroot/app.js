// Small browser helpers. Everything else runs on the server.
window.fd = {
  scrollToHash() {
    if (!location.hash) return;
    const el = document.getElementById(location.hash.slice(1));
    if (!el) return;
    el.scrollIntoView({ block: "center" });
    el.classList.add("flash");
  },
};

// Install as an app on phones (no offline mode: the family's data lives on the server).
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("/sw.js").catch(() => {}));
}

// Wall mode: keep the big clock ticking between the 5-minute reloads.
(function () {
  const el = document.getElementById("wall-clock");
  if (!el) return;
  const tick = () => {
    el.textContent = new Date().toLocaleTimeString("en-SG", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: "Asia/Singapore" })
      .replace(/\s?(am|pm)$/i, "");
  };
  setInterval(tick, 15000);
})();
