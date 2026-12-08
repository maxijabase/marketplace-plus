// Solo para desarrollo: le pide al service worker que revise si los archivos cambiaron.
// Si cambiaron, la extensión se recarga y esta página queda con la versión vieja: recargar la página.
try {
  chrome.runtime.sendMessage({ type: "fbmp-dev-check" }, (res) => {
    if (chrome.runtime.lastError) return;
    if (res && res.reloaded) console.info("[Marketplace Plus] extensión actualizada: recargá la página");
  });
} catch {}
