// Marketplace Plus — corre en el contexto de la página (world: MAIN) desde document_start.
// Lee los datos que Facebook ya descarga (JSON embebido + respuestas de /api/graphql/)
// y mejora la grilla nativa sin reemplazarla.
(() => {
  if (window.__fbmpLoaded) return;
  window.__fbmpLoaded = true;

  const LS_SEEN = "fbmp:seen";
  const LS_STRICT = "fbmp:strict";
  const LS_PDP = "fbmp:pdp";
  const LS_NEAR = "fbmp:nearRadius"; // radio que tenías antes de pasar a "Todo el país"
  const LS_GROUP = "fbmp:group";
  const SEARCH_PAGINATION = "CometMarketplaceSearchContentPaginationQuery";
  const COUNTRY_RADIUS = 3000; // km: alcanza para cubrir Argentina desde cualquier punto central
  const PROVINCES = {
    BA: "Buenos Aires",
    CF: "Ciudad de Buenos Aires",
    CT: "Catamarca",
    CC: "Chaco",
    CH: "Chubut",
    CB: "Córdoba",
    CN: "Corrientes",
    ER: "Entre Ríos",
    FM: "Formosa",
    JY: "Jujuy",
    LP: "La Pampa",
    LR: "La Rioja",
    MZ: "Mendoza",
    MN: "Misiones",
    NQ: "Neuquén",
    RN: "Río Negro",
    SA: "Salta",
    SJ: "San Juan",
    SL: "San Luis",
    SC: "Santa Cruz",
    SF: "Santa Fe",
    SE: "Santiago del Estero",
    TF: "Tierra del Fuego",
    TM: "Tucumán",
  };
  const SEEN_MAX = 5000;
  const MEDIA_NAME = "MarketplacePDPC2CMediaViewerWithImagesQuery";
  let mediaDocId = "10059604367394414"; // se actualiza solo si Facebook usa otro
  const MAX_PARALLEL = 3;

  // Consulta de la página de una publicación: la única que trae la descripción.
  // Estos valores son los de diciembre 2026; se reemplazan solos cada vez que abrís una publicación.
  const PDP_NAME = "MarketplacePDPContainerQuery";
  const MOD_KEYS = ["__csr", "__hsdp", "__hblp", "__sjsp"]; // "código que ya tengo cargado"
  const PV = (o) => {
    const r = {};
    for (const k in o) r["__relay_internal__pv__" + k + "relayprovider"] = o[k];
    return r;
  };
  const PDP_DEFAULT = {
    doc: "29846169271656891",
    vars: Object.assign(
      {
        enableJobEmployerActionBar: false,
        enableJobSeekerActionBar: false,
        feedbackSource: 56,
        feedLocation: "MARKETPLACE_MEGAMALL",
        referralCode: "null",
        referralSurfaceString: "search",
        scale: 2,
        shouldFetchLoggedOutSimilarListings: false,
        useDefaultActor: false,
      },
      PV({
        MarketplacePDPShouldUseListingRevamp: false,
        MarketplacePDPCometSimilarListings: false,
        MarketplacePDPShouldShowRelatedSearches: true,
        MarketplacePDPShouldShowLoggedOutSellerTrust: false,
        ShouldUpdateMarketplaceBoostListingBoostedStatus: false,
        MarketplacePDPShouldFetchSellerInfo: false,
        MarketplacePDPIsLoggedOut: false,
        GeminiUFISaveToKnowledgeHubGK: false,
        CometUFIShareActionMigration: true,
        GHLShouldChangeSponsoredDataFieldName: true,
        GHLShouldChangeAdIdFieldName: true,
        CometUFI_dedicated_comment_routable_dialog_gk: true,
        CometUFICommentAutoTranslationType: "ORIGINAL",
        IsWorkUser: false,
        CometUFICommentAvatarStickerAnimatedImage: false,
        CometUFICommentActionLinksRewriteEnabled: true,
        CometUFICommentActionLinkStableIDs: false,
        ShowWorkplaceAgentAttribution: false,
        CometUFIReactionsEnableShortName: false,
        CometUFISingleLineUFI: true,
        MarketplacePDPShouldShowBSGRecommendations: false,
        MarketplacePDPJobShouldShowInlineMessageComposer: false,
        MarketplacePDPJobShouldShowSharedGroupsSection: false,
        MarketplacePDPJobIsShareToGroupsEnabledOnComet: false,
        MarketplacePDPShouldShowFAQ: false,
        MarketplacePDPShouldShowRelatedCategories: false,
        MarketplacePDPShouldShowSupportFooter: false,
      })
    ),
    mod: null,
  };

  // ---------- almacenamiento ----------
  // Facebook borra de localStorage las claves que no reconoce, así que los datos viven en
  // chrome.storage.local. Este script corre dentro de la página (sin acceso a chrome.*):
  // bridge.js, en el mundo aislado de la extensión, hace de intermediario con eventos del DOM.
  const mem = {};
  const store = {
    get(k, d) {
      return Object.prototype.hasOwnProperty.call(mem, k) ? mem[k] : d;
    },
    set(k, v) {
      mem[k] = v;
      document.dispatchEvent(new CustomEvent("fbmp:set", { detail: JSON.stringify({ k, v }) }));
    },
  };

  const seenList = [];
  const seen = new Set();
  // 0 = apagada, 1 = solo título, 2 = título + descripción
  let strictMode = 0;
  let pdpConfig = PDP_DEFAULT;
  let groupMode = "none";
  let ssrRadius = null; // radio con el que Facebook armó la primera página

  function applyStored() {
    // lo marcado como visto antes de que llegaran los datos guardados no se pierde
    const merged = [...new Set([...store.get(LS_SEEN, []), ...seenList])].slice(-SEEN_MAX);
    const changed = merged.length !== seenList.length;
    seenList.length = 0;
    seenList.push(...merged);
    seen.clear();
    for (const id of merged) seen.add(id);
    if (changed) store.set(LS_SEEN, seenList);
    let s = store.get(LS_STRICT, 0);
    if (s === true) s = 1;
    strictMode = [0, 1, 2].includes(s) ? s : 0;
    pdpConfig = store.get(LS_PDP, null) || PDP_DEFAULT;
    groupMode = store.get(LS_GROUP, "none") === "province" ? "province" : "none";
  }

  document.addEventListener("fbmp:load", (e) => {
    try {
      Object.assign(mem, JSON.parse(e.detail));
    } catch {}
    applyStored();
    schedule();
  });
  document.dispatchEvent(new CustomEvent("fbmp:request"));

  function urlRadius() {
    const r = Number(new URLSearchParams(location.search).get("radius"));
    return r > 0 ? r : null;
  }

  function markSeen(id) {
    if (seen.has(id)) return;
    seen.add(id);
    seenList.push(id);
    if (seenList.length > SEEN_MAX) seenList.splice(0, seenList.length - SEEN_MAX);
    store.set(LS_SEEN, seenList);
  }

  // ---------- datos de publicaciones ----------
  const listings = new Map(); // id -> { title, photoId }
  const fullPhoto = new Map(); // id -> uri | null (resuelto)
  const pending = new Set(); // ids con pedido en curso

  function harvest(root) {
    const stack = [root];
    while (stack.length) {
      const o = stack.pop();
      if (!o || typeof o !== "object") continue;
      if (Array.isArray(o)) {
        for (let i = 0; i < o.length; i++) stack.push(o[i]);
        continue;
      }
      if (typeof o.marketplace_listing_title === "string" && o.id) {
        const prev = listings.get(o.id) || {};
        const geo = o.location && o.location.reverse_geocode;
        listings.set(o.id, {
          title: o.marketplace_listing_title,
          photoId: (o.primary_listing_photo && o.primary_listing_photo.id) || prev.photoId,
          state: (geo && geo.state) || prev.state,
        });
      }
      for (const k in o) {
        const v = o[k];
        if (v && typeof v === "object") stack.push(v);
      }
    }
  }

  function harvestText(txt) {
    if (!txt || txt.indexOf("marketplace_listing_title") === -1) return;
    txt = txt.replace(/^for \(;;\);/, "");
    for (const line of txt.split("\n")) {
      if (!line.trim()) continue;
      try {
        harvest(JSON.parse(line));
      } catch {}
    }
    schedule();
  }

  const parsedScripts = new WeakSet();
  function harvestScripts() {
    for (const s of document.querySelectorAll('script[type="application/json"]')) {
      if (parsedScripts.has(s)) continue;
      parsedScripts.add(s);
      const t = s.textContent;
      const rm = t.match(/"filter_radius_km":(\d+)/);
      if (rm) ssrRadius = Number(rm[1]);
      if (t.indexOf("marketplace_listing_title") === -1) continue;
      try {
        harvest(JSON.parse(t));
      } catch {}
    }
  }

  // ---------- interceptar GraphQL ----------
  // Facebook pide las páginas siguientes de una búsqueda siempre con 500 km, sin importar el radio
  // elegido. Se corrige el pedido antes de que salga para que use el radio de la primera página.
  function rewriteRequest(body) {
    if (typeof body !== "string" || body.indexOf(SEARCH_PAGINATION) === -1) return body;
    const radius = urlRadius() || ssrRadius;
    if (!radius) return body;
    try {
      const p = new URLSearchParams(body);
      if (p.get("fb_api_req_friendly_name") !== SEARCH_PAGINATION) return body;
      const v = JSON.parse(p.get("variables"));
      const b = v && v.params && v.params.browse_request_params;
      if (!b || b.filter_radius_km === radius) return body;
      b.filter_radius_km = radius;
      p.set("variables", JSON.stringify(v));
      return p.toString();
    } catch {
      return body;
    }
  }

  let tplBody = null; // cuerpo de un pedido real, para reutilizar los tokens de sesión
  function noteRequest(body) {
    if (typeof body !== "string") return;
    tplBody = body;
    try {
      const p = new URLSearchParams(body);
      const name = p.get("fb_api_req_friendly_name");
      // Búsqueda nueva dentro de la página (no paginación): ese es el radio elegido.
      if (name !== SEARCH_PAGINATION && body.indexOf("filter_radius_km") !== -1) {
        const rm = (p.get("variables") || "").match(/"filter_radius_km":(\d+)/);
        if (rm) ssrRadius = Number(rm[1]);
      }
      if (name === MEDIA_NAME && p.get("doc_id")) {
        mediaDocId = p.get("doc_id");
      }
      if (name === PDP_NAME && p.get("doc_id")) {
        // Abriste una publicación: guardar la consulta actual de Facebook y la lista de código cargado.
        const vars = JSON.parse(p.get("variables") || "{}");
        delete vars.targetId;
        const mod = {};
        for (const k of MOD_KEYS) if (p.has(k)) mod[k] = p.get(k);
        pdpConfig = { doc: p.get("doc_id"), vars, mod };
        store.set(LS_PDP, pdpConfig);
      }
    } catch {}
  }

  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (method, url) {
    this.__fbmpUrl = String(url);
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function (body) {
    if (this.__fbmpUrl && this.__fbmpUrl.indexOf("/api/graphql") !== -1) {
      body = rewriteRequest(body);
      noteRequest(body);
      this.addEventListener("load", () => {
        try {
          if (this.responseType === "" || this.responseType === "text") harvestText(this.responseText);
        } catch {}
      });
      return XS.call(this, body);
    }
    return XS.apply(this, arguments);
  };

  const nativeFetch = window.fetch;
  window.fetch = function (input, init) {
    try {
      const url0 = typeof input === "string" ? input : input && input.url;
      if (url0 && url0.indexOf("/api/graphql") !== -1 && init && typeof init.body === "string") {
        const nb = rewriteRequest(init.body);
        if (nb !== init.body) arguments[1] = Object.assign({}, init, { body: nb });
      }
    } catch {}
    const p = nativeFetch.apply(this, arguments);
    init = arguments[1];
    try {
      const url = typeof input === "string" ? input : input && input.url;
      if (url && url.indexOf("/api/graphql") !== -1) {
        noteRequest(init && init.body);
        p.then((r) => r.clone().text().then(harvestText)).catch(() => {});
      }
    } catch {}
    return p;
  };

  // ---------- fotos sin recorte ----------
  const queue = [];
  let active = 0;

  function requestFull(id) {
    if (fullPhoto.has(id) || pending.has(id)) return;
    pending.add(id);
    queue.push(id);
    pump();
  }

  function pump() {
    if (!tplBody) {
      setTimeout(pump, 500);
      return;
    }
    while (active < MAX_PARALLEL && queue.length) {
      const id = queue.shift();
      active++;
      fetchFull(id)
        .then((uri) => fullPhoto.set(id, uri))
        .catch(() => fullPhoto.set(id, null))
        .finally(() => {
          pending.delete(id);
          active--;
          schedule();
          pump();
        });
    }
  }

  async function fetchFull(id) {
    const p = new URLSearchParams(tplBody);
    p.set("doc_id", mediaDocId);
    p.set("fb_api_req_friendly_name", MEDIA_NAME);
    p.set("fb_api_caller_class", "RelayModern");
    p.set("variables", JSON.stringify({ targetId: id }));
    const r = await nativeFetch.call(window, "/api/graphql/", {
      method: "POST",
      body: p,
      credentials: "include",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "x-fb-friendly-name": MEDIA_NAME,
      },
    });
    if (!r.ok) return null;
    const txt = (await r.text()).replace(/^for \(;;\);/, "");
    const j = JSON.parse(txt.split("\n")[0]);
    const photos =
      (j &&
        j.data &&
        j.data.viewer &&
        j.data.viewer.marketplace_product_details_page &&
        j.data.viewer.marketplace_product_details_page.target &&
        j.data.viewer.marketplace_product_details_page.target.listing_photos) ||
      [];
    if (!photos.length) return null;
    const want = listings.get(id) && listings.get(id).photoId;
    const ph = photos.find((x) => want && x.id === want) || photos[0];
    return (ph && ph.image && ph.image.uri) || null;
  }

  // ---------- descripciones (para búsqueda estricta título + descripción) ----------
  const descriptions = new Map(); // id -> texto ("" si no tiene o falló)
  const descPending = new Set();
  const descQueue = [];
  let descActive = 0;

  function requestDesc(id) {
    if (descriptions.has(id) || descPending.has(id)) return;
    descPending.add(id);
    descQueue.push(id);
    pumpDesc();
  }

  function pumpDesc() {
    if (!tplBody) {
      setTimeout(pumpDesc, 500);
      return;
    }
    while (descActive < MAX_PARALLEL && descQueue.length) {
      const id = descQueue.shift();
      descActive++;
      fetchDesc(id)
        .then((d) => descriptions.set(id, d))
        .catch(() => descriptions.set(id, null)) // null = no se pudo saber: no se oculta
        .finally(() => {
          descPending.delete(id);
          descActive--;
          schedule();
          pumpDesc();
        });
    }
  }

  async function fetchDesc(id) {
    const cfg = pdpConfig;
    const p = new URLSearchParams(tplBody);
    p.set("doc_id", cfg.doc);
    p.set("fb_api_req_friendly_name", PDP_NAME);
    p.set("fb_api_caller_class", "RelayModern");
    p.set("variables", JSON.stringify(Object.assign({}, cfg.vars, { targetId: id })));
    if (cfg.mod) for (const k in cfg.mod) p.set(k, cfg.mod[k]);
    const ctl = new AbortController();
    const r = await nativeFetch.call(window, "/api/graphql/", {
      method: "POST",
      body: p,
      credentials: "include",
      signal: ctl.signal,
      headers: { "content-type": "application/x-www-form-urlencoded", "x-fb-friendly-name": PDP_NAME },
    });
    if (!r.ok || !r.body) return null;
    // Los datos vienen primero y después ~230 KB de código: cortar la descarga apenas llegan los datos.
    const reader = r.body.getReader();
    const dec = new TextDecoder();
    let txt = "";
    let json = null;
    for (;;) {
      const { done, value } = await reader.read();
      if (value) txt += dec.decode(value, { stream: !done });
      const cut = txt.indexOf(',"extensions":');
      if (cut !== -1) {
        ctl.abort();
        json = txt.slice(0, cut) + "}";
        break;
      }
      if (done) {
        json = txt.split("\n")[0];
        break;
      }
    }
    const j = JSON.parse(json.replace(/^for \(;;\);/, ""));
    const t =
      j &&
      j.data &&
      j.data.viewer &&
      j.data.viewer.marketplace_product_details_page &&
      j.data.viewer.marketplace_product_details_page.target;
    if (!t) return null;
    return (t.redacted_description && t.redacted_description.text) || "";
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const id = cardId(e.target.closest("a"));
        if (id) requestFull(id);
      }
    },
    { rootMargin: "600px 0px" }
  );
  const observedImgs = new WeakSet();

  // ---------- grilla ----------
  const norm = (s) =>
    s
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/\s+/g, " ")
      .trim();
  const clean = (s) => s.replace(/\s+/g, " ").trim();

  function cardId(a) {
    if (!a) return null;
    const m = (a.getAttribute("href") || "").match(/\/marketplace\/item\/(\d+)/);
    return m ? m[1] : null;
  }

  function searchTokens() {
    if (!/^\/marketplace\/.*search/.test(location.pathname)) return null;
    const q = new URLSearchParams(location.search).get("query");
    if (!q) return null;
    const t = norm(q).split(" ").filter(Boolean);
    return t.length ? t : null;
  }

  function leafSpans(a) {
    return [...a.querySelectorAll("span")].filter(
      (s) => !s.firstElementChild && s.textContent.trim() && !s.closest(".fbmp-title-wrap")
    );
  }

  function ensureTitle(a, title) {
    const full = clean(title);
    if (!full) return;
    const injected = a.querySelector(".fbmp-title-injected");
    if (injected) {
      if (injected.textContent !== full) injected.textContent = full;
      return;
    }
    const leaves = leafSpans(a);
    const target = norm(full);
    const existing = leaves.find((s) => norm(s.textContent) === target);
    if (existing) {
      existing.classList.add("fbmp-title");
      return;
    }
    if (leaves.length < 2) return;
    // Sin título: clonar el bloque de la ubicación (última línea) y ponerle el título.
    const price = leaves[0];
    const loc = leaves[leaves.length - 1];
    let wrap = loc;
    while (wrap.parentElement && !wrap.parentElement.contains(price)) wrap = wrap.parentElement;
    if (!wrap.parentElement || wrap === a) return;
    const clone = wrap.cloneNode(true);
    clone.classList.add("fbmp-title-wrap");
    const leaf =
      [...clone.querySelectorAll("span")].find((s) => !s.firstElementChild && s.textContent.trim()) || clone;
    leaf.textContent = full;
    leaf.classList.add("fbmp-title", "fbmp-title-injected");
    wrap.parentElement.insertBefore(clone, wrap);
  }

  const cellCache = new WeakMap();
  function gridCell(a) {
    if (cellCache.has(a)) return cellCache.get(a);
    let e = a;
    let cell = null;
    while (e.parentElement && e.parentElement !== document.body) {
      const p = e.parentElement;
      if (p.children.length > 3 && getComputedStyle(p).flexWrap === "wrap") {
        cell = e;
        break;
      }
      e = p;
    }
    cellCache.set(a, cell);
    return cell;
  }

  function setupImage(a, id) {
    const img = a.querySelector("img");
    if (!img) return;
    if (!img.classList.contains("fbmp-img")) img.classList.add("fbmp-img");
    const uri = fullPhoto.get(id);
    if (uri) {
      if (img.getAttribute("src") !== uri) {
        img.removeAttribute("srcset");
        img.setAttribute("src", uri);
      }
      return;
    }
    if (fullPhoto.has(id)) return; // falló, se queda la original
    if (!observedImgs.has(img)) {
      observedImgs.add(img);
      io.observe(img);
    }
  }

  // ---------- panel en la barra lateral ----------
  let panelEl = null;
  const STRICT_MODES = [
    [0, "No", "Mostrar todo lo que devuelve Marketplace"],
    [1, "Título", "Solo publicaciones cuyo título tiene todas las palabras buscadas"],
    [2, "Título + descripción", "Las palabras pueden estar en el título o en la descripción (pide la descripción a Facebook)"],
  ];
  const SCOPES = [
    ["near", "Cerca", "Usar la ubicación y el radio que elegiste en Marketplace"],
    ["country", "Todo el país", "Buscar en todo el país (radio de " + COUNTRY_RADIUS + " km)"],
  ];
  const GROUPS = [
    ["none", "Nada", "Grilla normal"],
    ["province", "Provincia", "Agrupar las publicaciones por provincia"],
  ];

  function currentScope() {
    return (urlRadius() || 0) >= COUNTRY_RADIUS ? "country" : "near";
  }

  function setScope(scope) {
    if (scope === currentScope()) return;
    const u = new URL(location.href);
    if (scope === "country") {
      store.set(LS_NEAR, urlRadius() || ssrRadius);
      u.searchParams.set("radius", String(COUNTRY_RADIUS));
    } else {
      const prev = store.get(LS_NEAR, null);
      if (prev && prev < COUNTRY_RADIUS) u.searchParams.set("radius", String(prev));
      else u.searchParams.delete("radius");
    }
    location.assign(u.href); // Facebook vuelve a armar la búsqueda con el radio nuevo
  }

  function makeSection(key, label, options, onPick) {
    const sec = document.createElement("div");
    sec.className = "fbmp-section";
    sec.dataset.section = key;
    sec.innerHTML =
      '<div class="fbmp-toggle-head"><span class="fbmp-toggle-label"></span><span class="fbmp-count"></span></div>' +
      '<div class="fbmp-seg" role="radiogroup"></div>';
    sec.querySelector(".fbmp-toggle-label").textContent = label;
    const seg = sec.querySelector(".fbmp-seg");
    seg.setAttribute("aria-label", label);
    for (const [value, text, help] of options) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = text;
      b.title = help;
      b.dataset.value = String(value);
      b.setAttribute("role", "radio");
      b.addEventListener("click", () => onPick(value));
      seg.appendChild(b);
    }
    return sec;
  }

  function syncSection(sec, value, countText) {
    for (const b of sec.querySelectorAll(".fbmp-seg button")) {
      const on = b.dataset.value === String(value);
      if (b.classList.contains("fbmp-on") !== on) b.classList.toggle("fbmp-on", on);
      b.setAttribute("aria-checked", String(on));
    }
    const count = sec.querySelector(".fbmp-count");
    if (count.textContent !== (countText || "")) count.textContent = countText || "";
  }

  function ensurePanel(show, tokens, hidden, checking) {
    if (!show) {
      if (panelEl) panelEl.remove();
      panelEl = null;
      return;
    }
    if (!panelEl) {
      panelEl = document.createElement("div");
      panelEl.className = "fbmp-toggle";
      panelEl.appendChild(makeSection("scope", "Alcance", SCOPES, setScope));
      panelEl.appendChild(
        makeSection("group", "Agrupar por", GROUPS, (v) => {
          groupMode = v;
          store.set(LS_GROUP, v);
          schedule();
        })
      );
      panelEl.appendChild(
        makeSection("strict", "Búsqueda estricta", STRICT_MODES, (v) => {
          strictMode = v;
          store.set(LS_STRICT, v);
          schedule();
        })
      );
    }
    // si se creó antes que la barra lateral quedó flotando: reubicarlo apenas aparezca el buscador
    if (!panelEl.isConnected || panelEl.classList.contains("fbmp-floating")) placePanel();
    const sec = (k) => panelEl.querySelector('[data-section="' + k + '"]');
    syncSection(sec("scope"), currentScope());
    syncSection(sec("group"), groupMode);
    const strictSec = sec("strict");
    strictSec.hidden = !tokens;
    const parts = [];
    if (strictMode && hidden) parts.push(hidden + " ocultas");
    if (strictMode === 2 && checking) parts.push("revisando " + checking + "…");
    syncSection(strictSec, strictMode, parts.join(" · "));
  }

  function placePanel() {
    const input = [...document.querySelectorAll('input[type="search"], input[type="text"]')].find((i) =>
      /marketplace/i.test((i.getAttribute("aria-label") || "") + " " + (i.getAttribute("placeholder") || ""))
    );
    let anchor = input && (input.closest("label") || input.parentElement);
    // subir hasta un bloque de ancho completo dentro de la barra lateral
    while (anchor && anchor.parentElement && anchor.parentElement.offsetWidth <= anchor.offsetWidth + 40 && anchor.parentElement.children.length === 1) {
      anchor = anchor.parentElement;
    }
    if (anchor && anchor.parentElement) {
      panelEl.classList.remove("fbmp-floating");
      anchor.parentElement.insertBefore(panelEl, anchor.nextSibling);
    } else if (!panelEl.isConnected) {
      // (si ya está flotando no se vuelve a insertar: cada inserción dispararía otra pasada)
      panelEl.classList.add("fbmp-floating");
      document.body.appendChild(panelEl);
    }
  }

  // ---------- agrupar por provincia ----------
  // No se mueven nodos de Facebook (React se rompería): se usa `order` de CSS dentro de la grilla
  // flex y se agregan encabezados que ocupan toda la fila.
  let groupOrder = new Map(); // clave -> índice, por orden de aparición (los más cercanos primero)
  const cellGroup = new WeakMap(); // celda -> clave (se conserva aunque Facebook vacíe la celda)
  const ordered = new Set(); // elementos a los que les pusimos `order`

  function groupName(key) {
    if (key === "?") return "Sin ubicación";
    return PROVINCES[key] || key;
  }

  function setOrder(el, n) {
    const v = String(n);
    if (el.style.order !== v) el.style.order = v;
    ordered.add(el);
  }

  function clearGrouping() {
    for (const el of ordered) el.style.order = "";
    ordered.clear();
    for (const h of document.querySelectorAll(".fbmp-group-head")) h.remove();
  }

  function applyGrouping(containers) {
    for (const box of containers) {
      const heads = new Map();
      for (const h of box.querySelectorAll(":scope > .fbmp-group-head")) heads.set(h.dataset.key, h);
      // Se cuenta por celda (no por tarjeta dibujada): Facebook vacía las celdas fuera de pantalla.
      const counts = new Map();
      const kids = box.children;
      for (let i = 0; i < kids.length; i++) {
        const el = kids[i];
        if (el.classList.contains("fbmp-group-head")) continue;
        const key = cellGroup.get(el);
        if (key == null) {
          setOrder(el, 9000000 + i); // cargadores y relleno: al final
          continue;
        }
        setOrder(el, (groupOrder.get(key) + 1) * 100000 + i);
        if (!el.classList.contains("fbmp-hidden")) counts.set(key, (counts.get(key) || 0) + 1);
      }
      for (const [key, gi] of groupOrder) {
        let h = heads.get(key);
        if (!h) {
          h = document.createElement("div");
          h.className = "fbmp-group-head";
          h.dataset.key = key;
          box.appendChild(h);
        }
        setOrder(h, (gi + 1) * 100000 - 1);
        const n = counts.get(key) || 0;
        const txt = groupName(key) + " · " + n;
        if (h.textContent !== txt) h.textContent = txt;
        h.hidden = n === 0;
      }
    }
  }

  // ---------- ciclo principal ----------
  let lastHref = "";
  let lastSearchKey = "";
  function checkRoute() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    const m = location.pathname.match(/^\/marketplace\/item\/(\d+)/);
    if (m) markSeen(m[1]);
    else {
      // búsqueda distinta: empezar el agrupamiento de cero (abrir y cerrar una publicación no cuenta)
      const key = location.pathname + location.search;
      if (key !== lastSearchKey) {
        lastSearchKey = key;
        groupOrder = new Map();
        clearGrouping();
      }
    }
    schedule();
  }

  function process() {
    if (!location.pathname.startsWith("/marketplace")) {
      ensurePanel(false);
      clearGrouping();
      return;
    }
    harvestScripts();
    const isSearch = /^\/marketplace\/.*search/.test(location.pathname);
    const tokens = searchTokens();
    const grouping = isSearch && groupMode === "province";
    let hidden = 0;
    let checking = 0;
    const containers = new Set();
    for (const a of document.querySelectorAll('a[href*="/marketplace/item/"]')) {
      if (!a.querySelector("img")) continue;
      const id = cardId(a);
      if (!id) continue;
      if (!a.classList.contains("fbmp-card")) a.classList.add("fbmp-card");
      const isSeen = seen.has(id);
      if (a.classList.contains("fbmp-seen") !== isSeen) a.classList.toggle("fbmp-seen", isSeen);
      const info = listings.get(id);
      if (info) ensureTitle(a, info.title);
      setupImage(a, id);

      const state = strictState(id, info, tokens);
      if (state === "hide") hidden++;
      if (state === "checking") checking++;
      const cell = gridCell(a);
      if (cell) {
        const hide = state === "hide";
        const chk = state === "checking";
        if (cell.classList.contains("fbmp-hidden") !== hide) cell.classList.toggle("fbmp-hidden", hide);
        if (cell.classList.contains("fbmp-checking") !== chk) cell.classList.toggle("fbmp-checking", chk);
        if (grouping) {
          const key = (info && info.state) || "?";
          cellGroup.set(cell, key);
          if (!groupOrder.has(key)) groupOrder.set(key, groupOrder.size);
          if (cell.parentElement) containers.add(cell.parentElement);
        }
      }
    }
    if (grouping) applyGrouping(containers);
    else if (ordered.size) clearGrouping();
    ensurePanel(isSearch, tokens, hidden, checking);
  }

  // "show" | "hide" | "checking"
  function strictState(id, info, tokens) {
    if (!strictMode || !tokens || !info) return "show";
    const title = norm(info.title);
    if (tokens.every((t) => title.includes(t))) return "show";
    if (strictMode === 1) return "hide";
    if (!descriptions.has(id)) {
      requestDesc(id);
      return "checking";
    }
    const desc = descriptions.get(id);
    if (desc === null) return "show"; // no se pudo leer: ante la duda, se muestra
    const text = title + " " + norm(desc);
    return tokens.every((t) => text.includes(t)) ? "show" : "hide";
  }

  let timer = 0;
  function schedule() {
    if (timer) return;
    timer = setTimeout(() => {
      timer = 0;
      try {
        process();
      } catch (e) {
        console.warn("[Marketplace Plus]", e);
      }
    }, 120);
  }

  function start() {
    new MutationObserver(schedule).observe(document.documentElement, { childList: true, subtree: true });
    setInterval(checkRoute, 400);
    checkRoute();
    schedule();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
