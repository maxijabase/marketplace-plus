// Solo para desarrollo: recarga la extensión sola cuando cambian sus archivos en disco.
// Una extensión cargada "sin empaquetar" lee sus archivos directo del disco, así que alcanza
// con compararlos cada vez que se abre una página de Facebook (dev-ping.js avisa).
// Sacar este archivo, dev-ping.js y sus entradas del manifest antes de publicarla.

const WATCHED = ["manifest.json", "inject.js", "styles.css", "bridge.js", "dev-ping.js", "dev-reload.js"];

async function snapshot() {
  const parts = await Promise.all(
    WATCHED.map((f) =>
      fetch(chrome.runtime.getURL(f), { cache: "no-store" })
        .then((r) => r.text())
        .catch(() => "")
    )
  );
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("\u0000")));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function check() {
  const now = await snapshot();
  const { baseline } = await chrome.storage.session.get("baseline");
  if (!baseline) {
    await chrome.storage.session.set({ baseline: now });
    return false;
  }
  if (baseline !== now) {
    chrome.runtime.reload(); // borra storage.session: la próxima versión arranca con su propia base
    return true;
  }
  return false;
}

chrome.runtime.onInstalled.addListener(() => check());
chrome.runtime.onStartup.addListener(() => check());
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  if (msg && msg.type === "fbmp-dev-check") {
    check().then((reloaded) => reply({ reloaded }));
    return true;
  }
});
