// Corre en el mundo aislado de la extensión: guarda en chrome.storage.local lo que pide inject.js
// (que corre dentro de la página y no tiene acceso a chrome.*). Facebook no puede borrar estos datos.
//
// Dos tipos de datos:
//  - "fbmp:*": preferencias y estado (visto, modos del panel...). Se mandan todas juntas al cargar.
//  - "c:*": caché con vencimiento ({ v, exp }). Se piden por clave, a medida que hacen falta.

const MAX_CACHE_ENTRIES = 20000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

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

// Avisarle a inject.js lo que cambió en otra pestaña: publicaciones vistas (si no, cada pestaña pisaba la
// lista de las demás), contador de pedidos y las consultas de Facebook aprendidas al abrir una publicación.
// Las preferencias del panel no se sincronizan a propósito: cambiar un filtro no debería alterar las otras
// pestañas abiertas.
const SHARED = ["fbmp:seen", "fbmp:stats", "fbmp:pdp", "fbmp:media"];
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== "local") return;
  const own = {};
  for (const k of SHARED) if (changes[k] && changes[k].newValue !== undefined) own[k] = changes[k].newValue;
  if (Object.keys(own).length) document.dispatchEvent(new CustomEvent("fbmp:load", { detail: JSON.stringify(own) }));
});

document.addEventListener("fbmp:cache-get", (e) => {
  try {
    const { rid, keys } = JSON.parse(e.detail);
    const wanted = (keys || []).filter((k) => typeof k === "string" && k.startsWith("c:"));
    chrome.storage.local.get(wanted, (data) => {
      document.dispatchEvent(new CustomEvent("fbmp:cache-res", { detail: JSON.stringify({ rid, data: data || {} }) }));
    });
  } catch {}
});

document.addEventListener("fbmp:cache-set", (e) => {
  try {
    const entries = JSON.parse(e.detail);
    const out = {};
    for (const k in entries) if (k.startsWith("c:")) out[k] = entries[k];
    chrome.storage.local.set(out);
  } catch {}
});

document.addEventListener("fbmp:cache-del", (e) => {
  try {
    const keys = JSON.parse(e.detail).filter((k) => typeof k === "string" && k.startsWith("c:"));
    if (keys.length) chrome.storage.local.remove(keys);
  } catch {}
});

document.addEventListener("fbmp:cache-clear", () => {
  chrome.storage.local.get(null, (data) => {
    const keys = Object.keys(data || {}).filter((k) => k.startsWith("c:"));
    if (keys.length) chrome.storage.local.remove(keys);
  });
});

// Limpieza: borrar lo vencido y, si la caché creció demasiado, lo que vence primero.
function prune() {
  chrome.storage.local.get(null, (data) => {
    const now = Date.now();
    if (data["meta:lastPrune"] && now - data["meta:lastPrune"] < PRUNE_EVERY_MS) return;
    const live = [];
    const remove = [];
    for (const k in data) {
      if (!k.startsWith("c:")) continue;
      const e = data[k];
      if (!e || typeof e.exp !== "number" || e.exp <= now) remove.push(k);
      else live.push([k, e.exp]);
    }
    if (live.length > MAX_CACHE_ENTRIES) {
      live.sort((a, b) => a[1] - b[1]);
      for (const [k] of live.slice(0, live.length - MAX_CACHE_ENTRIES)) remove.push(k);
    }
    if (remove.length) chrome.storage.local.remove(remove);
    chrome.storage.local.set({ "meta:lastPrune": now });
  });
}

sendAll();
setTimeout(prune, 5000);
