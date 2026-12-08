// Corre en el mundo aislado de la extensión: guarda en chrome.storage.local lo que pide inject.js
// (que corre dentro de la página y no tiene acceso a chrome.*). Facebook no puede borrar estos datos.

function sendAll() {
  chrome.storage.local.get(null, (data) => {
    const own = {};
    for (const k in data || {}) if (k.startsWith("fbmp:")) own[k] = data[k];
    document.dispatchEvent(new CustomEvent("fbmp:load", { detail: JSON.stringify(own) }));
  });
}

document.addEventListener("fbmp:set", (e) => {
  try {
    const { k, v } = JSON.parse(e.detail);
    if (typeof k === "string" && k.startsWith("fbmp:")) chrome.storage.local.set({ [k]: v });
  } catch {}
});
document.addEventListener("fbmp:request", sendAll);
sendAll();
