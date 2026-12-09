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
  const LS_DUP = "fbmp:dup";
  const LS_OPEN = "fbmp:open";
  const LS_STATS = "fbmp:stats";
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
  let openMode = "quick"; // "quick" = vista rápida en un diálogo, "page" = página de Facebook
  let dupMode = "group"; // "group" = una tarjeta por grupo de repetidas, "show" = mostrar todas marcadas
  let ssrRadius = null; // radio con el que Facebook armó la primera página

  function applyStored() {
    // lo marcado como visto antes de que llegaran los datos guardados no se pierde
    // (ni lo que marcaron otras pestañas: bridge.js avisa cuando cambia la lista guardada)
    const stored = store.get(LS_SEEN, []);
    const merged = [...new Set([...stored, ...seenList])].slice(-SEEN_MAX);
    const changed = merged.length !== stored.length; // solo se guarda si falta algo en lo guardado
    seenList.length = 0;
    seenList.push(...merged);
    seen.clear();
    for (const id of merged) seen.add(id);
    if (changed) store.set(LS_SEEN, seenList);
    let s = store.get(LS_STRICT, 0);
    if (s === true) s = 1;
    strictMode = [0, 1, 2].includes(s) ? s : 0;
    pdpConfig = store.get(LS_PDP, null) || PDP_DEFAULT;
    dupMode = store.get(LS_DUP, "group") === "show" ? "show" : "group";
    openMode = store.get(LS_OPEN, "quick") === "page" ? "page" : "quick";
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

  // La portada, al hacer scroll, trae las publicaciones con otra forma: { entity_id, data: { title, price }, ... }
  // y los importes multiplicados por 100. Solo se convierten pesos (lo verificado): el multiplicador
  // depende de la moneda. Para el resto, el precio se toma del texto de la tarjeta.
  function harvestFeedItem(o) {
    const id = String(o.entity_id);
    const prev = listings.get(id) || {};
    const geo = o.entity && o.entity.location && o.entity.location.reverse_geocode;
    const ars = !!(o.data.price && o.data.price.currency === "ARS");
    const money = (m) => (ars && m && m.amount_with_offset != null ? Number(m.amount_with_offset) / 100 : null);
    const text = (n) => (n == null ? "" : "$" + n.toLocaleString("en-US"));
    const price = money(o.data.price);
    const strike = money(o.strikethrough_price);
    listings.set(id, {
      ...prev,
      title: o.data.title,
      photoId: (o.photo && o.photo.id) || prev.photoId,
      photoUri: (o.photo && o.photo.default_image && o.photo.default_image.uri) || prev.photoUri,
      state: (geo && geo.state) || prev.state,
      city: (geo && geo.city) || prev.city,
      price: price ?? prev.price ?? null,
      priceText: text(price) || prev.priceText,
      strike: strike || 0,
      strikeText: text(strike),
      ct: (o.listing && o.listing.creation_time) || prev.ct,
    });
  }
  const hasListings = (t) => t.indexOf("marketplace_listing_title") !== -1 || t.indexOf('"product_item_id"') !== -1;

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
          city: (geo && geo.city) || prev.city,
          photoUri:
            (o.primary_listing_photo && o.primary_listing_photo.image && o.primary_listing_photo.image.uri) ||
            prev.photoUri,
          seller: (o.marketplace_listing_seller && o.marketplace_listing_seller.id) || prev.seller,
          // null = precio desconocido (no confundir con 0, que es "Gratis")
          price: o.listing_price && o.listing_price.amount != null ? Number(o.listing_price.amount) : prev.price ?? null,
          // la búsqueda lo trae en listing_price.formatted_amount; la portada, en formatted_price.text
          priceText:
            (o.listing_price && o.listing_price.formatted_amount) ||
            (o.formatted_price && o.formatted_price.text) ||
            prev.priceText,
          strike: Number(o.strikethrough_price && o.strikethrough_price.amount) || 0,
          strikeText: (o.strikethrough_price && o.strikethrough_price.formatted_amount) || "",
          subs: Array.isArray(o.custom_sub_titles_with_rendering_flags)
            ? o.custom_sub_titles_with_rendering_flags.map((x) => x && (x.subtitle || x.text)).filter((x) => typeof x === "string" && x)
            : prev.subs || [],
          ct: o.creation_time || prev.ct,
        });
      } else if (o.entity_id && o.data && typeof o.data.title === "string") {
        harvestFeedItem(o);
      }
      for (const k in o) {
        const v = o[k];
        if (v && typeof v === "object") stack.push(v);
      }
    }
  }

  function harvestText(txt) {
    if (!txt || !hasListings(txt)) return;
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
      if (!hasListings(t)) continue;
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

  // ---------- pedidos a Facebook: caché con vencimiento + límite de ritmo ----------
  // Todo lo que se le pide a Facebook (foto sin recorte, descripción) pasa por acá:
  // 1) memoria de esta pestaña, 2) caché persistente (chrome.storage vía bridge.js),
  // 3) recién ahí un pedido, en una cola con máximo de pedidos en paralelo, separación mínima
  //    entre pedidos, espera creciente si Facebook falla o limita, y pausa con la pestaña oculta.
  const MIN = 60 * 1000;
  const DAY = 24 * 60 * MIN;
  const MIN_GAP_MS = 400; // ~2,5 pedidos por segundo como máximo
  const MAX_TRIES = 3;

  // --- caché persistente (bridge.js la guarda en chrome.storage.local) ---
  let ridSeq = 0;
  const cacheWaiters = new Map();
  document.addEventListener("fbmp:cache-res", (e) => {
    try {
      const { rid, data } = JSON.parse(e.detail);
      const done = cacheWaiters.get(rid);
      if (done) {
        cacheWaiters.delete(rid);
        done(data || {});
      }
    } catch {}
  });
  function cacheGet(keys) {
    return new Promise((resolve) => {
      if (!keys.length) return resolve({});
      const rid = ++ridSeq;
      cacheWaiters.set(rid, resolve);
      document.dispatchEvent(new CustomEvent("fbmp:cache-get", { detail: JSON.stringify({ rid, keys }) }));
      setTimeout(() => {
        // si la extensión no responde (p. ej. se está recargando), seguir sin caché
        if (cacheWaiters.has(rid)) {
          cacheWaiters.delete(rid);
          resolve({});
        }
      }, 3000);
    });
  }
  const cacheBuf = {};
  let cacheTimer = 0;
  function cacheSet(key, value, ttl) {
    cacheBuf[key] = { v: value, exp: Date.now() + ttl, at: Date.now() }; // at: cuándo se consultó
    if (!cacheTimer)
      cacheTimer = setTimeout(() => {
        cacheTimer = 0;
        const out = Object.assign({}, cacheBuf);
        for (const k in cacheBuf) delete cacheBuf[k];
        document.dispatchEvent(new CustomEvent("fbmp:cache-set", { detail: JSON.stringify(out) }));
      }, 800);
  }
  const fresh = (entry) => entry && typeof entry.exp === "number" && entry.exp > Date.now();

  // --- estadísticas (se muestran en el panel) ---
  const stats = { cacheHits: 0 };
  const fetchedAt = new Map(); // "kind:id" -> cuándo se le pidió el dato a Facebook
  const bypass = new Set(); // "kind:id" que hay que volver a pedir sin mirar la caché
  function todayKey() {
    const d = new Date();
    return d.getFullYear() + "-" + (d.getMonth() + 1) + "-" + d.getDate();
  }
  function countRequest() {
    const s = store.get(LS_STATS, null);
    const day = todayKey();
    const n = s && s.day === day ? s.n + 1 : 1;
    store.set(LS_STATS, { day, n });
  }
  function requestsToday() {
    const s = store.get(LS_STATS, null);
    return s && s.day === todayKey() ? s.n : 0;
  }

  // --- tipos de dato que se piden ---
  class FbError extends Error {} // Facebook respondió con error o limitó: reintentar más tarde

  // La URL de una foto del CDN trae su vencimiento firmado (parámetro oe, segundos en hexadecimal).
  function photoTtl(uri) {
    try {
      const oe = new URL(uri).searchParams.get("oe");
      const exp = parseInt(oe, 16) * 1000 - 60 * MIN;
      if (exp > Date.now()) return Math.min(exp - Date.now(), 7 * DAY);
    } catch {}
    return DAY;
  }

  // Datos que se le piden a Facebook. Cada tipo tiene su memoria, su prefijo de caché y su vencimiento.
  const fullPhoto = new Map(); // id -> uri de la foto principal sin recorte | null
  const galleries = new Map(); // id -> [uri, ...] todas las fotos sin recorte | null
  const descriptions = new Map(); // id -> texto | "" (no tiene) | null (no se pudo saber)
  const details = new Map(); // id -> detalle de la publicación (ver fetchDetails) | null
  const KINDS = {
    photo: { mem: fullPhoto, prefix: "c:p:", fetch: (id) => fetchPhoto(id), ttl: (v) => (v ? photoTtl(v) : DAY) },
    gallery: {
      mem: galleries,
      prefix: "c:g:",
      fetch: (id) => fetchGallery(id),
      ttl: (v) => (v && v.length ? Math.min(...v.map(photoTtl)) : DAY),
    },
    desc: { mem: descriptions, prefix: "c:d:", fetch: (id) => fetchDesc(id), ttl: (v) => (v ? 7 * DAY : DAY) },
    // el precio y el estado cambian: el detalle se guarda menos tiempo que la descripción
    details: { mem: details, prefix: "c:v:", fetch: (id) => fetchDetailsKind(id), ttl: () => DAY },
  };

  const known = new Set(); // "kind:id" ya pedidos (a la caché o a la red)
  const waiters = new Map(); // "kind:id" -> [resolve] de quien espera el dato (vista rápida)
  const priority = new Set(); // "kind:id" que pidió el usuario: pasan adelante en la cola
  let lookupBuf = [];
  let lookupTimer = 0;

  function setMem(kind, id, v) {
    KINDS[kind].mem.set(id, v);
    const k = kind + ":" + id;
    const list = waiters.get(k);
    if (list) {
      waiters.delete(k);
      for (const resolve of list) resolve(v);
    }
  }

  // Guarda un dato que llegó "de yapa" con otro pedido (p. ej. la galería trae la foto principal).
  function storeAux(kind, id, v) {
    const K = KINDS[kind];
    if (v === null || v === undefined || (K.mem.has(id) && K.mem.get(id) !== null)) return;
    fetchedAt.set(kind + ":" + id, Date.now());
    setMem(kind, id, v);
    cacheSet(K.prefix + id, v, K.ttl(v));
  }

  // Olvidar lo guardado de una publicación y volver a pedírselo a Facebook.
  function refreshListing(id) {
    for (const kind in KINDS) {
      const k = kind + ":" + id;
      KINDS[kind].mem.delete(id);
      known.delete(k);
      fetchedAt.delete(k);
      bypass.add(k);
    }
    document.dispatchEvent(
      new CustomEvent("fbmp:cache-del", { detail: JSON.stringify(Object.values(KINDS).map((K) => K.prefix + id)) })
    );
  }

  // Vaciar toda la caché (memoria de la pestaña y almacenamiento de la extensión).
  function clearCache() {
    for (const kind in KINDS) KINDS[kind].mem.clear();
    known.clear();
    fetchedAt.clear();
    stats.cacheHits = 0;
    document.dispatchEvent(new CustomEvent("fbmp:cache-clear"));
  }

  // "hace 5 minutos" para la fecha de consulta (más fino que ago(), que es para publicaciones)
  function agoShort(ms) {
    const s = Math.max(0, (Date.now() - ms) / 1000);
    if (s < 60) return "recién";
    if (s < 3600) return "hace " + Math.round(s / 60) + " min";
    if (s < 86400) return "hace " + Math.round(s / 3600) + " h";
    const d = Math.round(s / 86400);
    return "hace " + d + (d === 1 ? " día" : " días");
  }

  function want(kind, id, urgent) {
    const k = kind + ":" + id;
    if (KINDS[kind].mem.has(id)) return;
    if (urgent) {
      priority.add(k);
      const i = netQueue.findIndex((j) => j.kind === kind && j.id === id);
      if (i > 0) netQueue.unshift(netQueue.splice(i, 1)[0]);
    }
    if (known.has(k)) return;
    known.add(k);
    lookupBuf.push([kind, id]);
    if (!lookupTimer) lookupTimer = setTimeout(lookup, urgent ? 0 : 60);
  }

  // Promesa que se cumple cuando el dato está (de memoria, caché o Facebook). Para la vista rápida.
  function getData(kind, id) {
    const mem = KINDS[kind].mem;
    if (mem.has(id)) return Promise.resolve(mem.get(id));
    return new Promise((resolve) => {
      const k = kind + ":" + id;
      if (!waiters.has(k)) waiters.set(k, []);
      waiters.get(k).push(resolve);
      want(kind, id, true);
    });
  }

  // Revisa la caché de todo lo pedido en esta tanda con una sola consulta.
  async function lookup() {
    lookupTimer = 0;
    const batch = lookupBuf;
    lookupBuf = [];
    const data = await cacheGet(batch.map(([kind, id]) => KINDS[kind].prefix + id));
    let hit = false;
    for (const [kind, id] of batch) {
      const entry = data[KINDS[kind].prefix + id];
      const bk = kind + ":" + id;
      if (fresh(entry) && !bypass.has(bk)) {
        // datos guardados antes de registrar "at": el detalle se deduce de su vencimiento (1 día)
        const at = entry.at || (kind === "details" ? entry.exp - DAY : 0);
        if (at) fetchedAt.set(bk, at);
        setMem(kind, id, entry.v);
        stats.cacheHits++;
        hit = true;
      } else {
        const job = { kind, id, tries: 0 };
        if (priority.has(kind + ":" + id)) netQueue.unshift(job);
        else netQueue.push(job);
      }
    }
    if (hit) schedule();
    pump();
  }

  const netQueue = [];
  let netActive = 0;
  let lastStart = 0;
  let backoffUntil = 0;
  let failStreak = 0;
  let pumpTimer = 0;

  function pumpLater(ms) {
    if (!pumpTimer) pumpTimer = setTimeout(() => ((pumpTimer = 0), pump()), ms);
  }

  function pump() {
    if (!netQueue.length) return;
    if (!tplBody) return pumpLater(500); // todavía no hay un pedido de Facebook para copiar la sesión
    if (document.hidden) return; // se retoma en visibilitychange
    const now = Date.now();
    if (now < backoffUntil) return pumpLater(backoffUntil - now);
    if (netActive >= MAX_PARALLEL) return;
    const wait = lastStart + MIN_GAP_MS - now;
    if (wait > 0) return pumpLater(wait);
    const job = netQueue.shift();
    const K = KINDS[job.kind];
    if (K.mem.has(job.id)) return pump(); // llegó de yapa con otro pedido
    lastStart = now;
    netActive++;
    countRequest();
    K.fetch(job.id)
      .then((v) => {
        failStreak = 0;
        fetchedAt.set(job.kind + ":" + job.id, Date.now());
        bypass.delete(job.kind + ":" + job.id);
        setMem(job.kind, job.id, v);
        if (v === null) cacheSet(K.prefix + job.id, null, 10 * MIN); // falló: reintentar en un rato
        else cacheSet(K.prefix + job.id, v, K.ttl(v));
      })
      .catch((err) => {
        if (err instanceof FbError || (err && err.name === "TypeError")) {
          // Facebook falló o limitó: esperar cada vez más antes de seguir (2 s, 4 s, 8 s… hasta 2 min)
          failStreak++;
          backoffUntil = Date.now() + Math.min(2 * MIN, 1000 * 2 ** failStreak);
          if (++job.tries < MAX_TRIES) return netQueue.push(job);
        }
        setMem(job.kind, job.id, null);
      })
      .finally(() => {
        netActive--;
        schedule();
        pump();
      });
    pump(); // puede arrancar otro si hay lugar
  }
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) pump();
  });

  function gqlBody(docId, name, vars, mod) {
    const p = new URLSearchParams(tplBody);
    p.set("doc_id", docId);
    p.set("fb_api_req_friendly_name", name);
    p.set("fb_api_caller_class", "RelayModern");
    p.set("variables", JSON.stringify(vars));
    if (mod) for (const k in mod) p.set(k, mod[k]);
    return p;
  }

  function pdpTarget(j) {
    if (!j || !j.data) {
      if (j && j.errors) throw new FbError(j.errors[0] && j.errors[0].message);
      return null;
    }
    const page = j.data.viewer && j.data.viewer.marketplace_product_details_page;
    return (page && page.target) || null;
  }

  // Todas las fotos de una publicación, sin recorte (consulta liviana de la galería, ~6 KB).
  async function fetchMedia(id) {
    const r = await nativeFetch.call(window, "/api/graphql/", {
      method: "POST",
      body: gqlBody(mediaDocId, MEDIA_NAME, { targetId: id }),
      credentials: "include",
      headers: { "content-type": "application/x-www-form-urlencoded", "x-fb-friendly-name": MEDIA_NAME },
    });
    if (!r.ok) throw new FbError("HTTP " + r.status);
    const txt = (await r.text()).replace(/^for \(;;\);/, "");
    const t = pdpTarget(JSON.parse(txt.split("\n")[0]));
    const photos = ((t && t.listing_photos) || []).filter((p) => p && p.image && p.image.uri);
    return photos.length ? photos : null;
  }
  function primaryOf(id, photos) {
    const wanted = listings.get(id) && listings.get(id).photoId;
    const ph = photos.find((x) => wanted && x.id === wanted) || photos[0];
    return ph.image.uri;
  }
  async function fetchPhoto(id) {
    const photos = await fetchMedia(id);
    if (!photos) return null;
    storeAux("gallery", id, photos.map((p) => p.image.uri));
    return primaryOf(id, photos);
  }
  async function fetchGallery(id) {
    const photos = await fetchMedia(id);
    if (!photos) return null;
    storeAux("photo", id, primaryOf(id, photos));
    return photos.map((p) => p.image.uri);
  }

  // Página de la publicación (~18 KB de datos): descripción, vendedor, atributos, etc.
  async function fetchPdp(id) {
    const cfg = pdpConfig;
    const ctl = new AbortController();
    const r = await nativeFetch.call(window, "/api/graphql/", {
      method: "POST",
      body: gqlBody(cfg.doc, PDP_NAME, Object.assign({}, cfg.vars, { targetId: id }), cfg.mod),
      credentials: "include",
      signal: ctl.signal,
      headers: { "content-type": "application/x-www-form-urlencoded", "x-fb-friendly-name": PDP_NAME },
    });
    if (!r.ok || !r.body) throw new FbError("HTTP " + r.status);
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
    return pdpTarget(JSON.parse(json.replace(/^for \(;;\);/, "")));
  }

  function detailsFrom(t) {
    const price = t.listing_price || {};
    const seller = t.marketplace_listing_seller || {};
    return {
      title: t.marketplace_listing_title || t.base_marketplace_listing_title || "",
      price: price.formatted_amount || "",
      strike: (t.strikethrough_price && t.strikethrough_price.formatted_amount) || "",
      description: (t.redacted_description && t.redacted_description.text) || "",
      location: (t.location_text && t.location_text.text) || "",
      ct: t.creation_time || 0,
      attributes: (t.attribute_data || [])
        .filter((a) => a && a.attribute_name && (a.label || a.value))
        .map((a) => ({ name: a.attribute_name, value: a.label || a.value })),
      seller: seller.id ? { id: seller.id, name: seller.name || "" } : null,
      sold: !!t.is_sold,
      pending: !!t.is_pending,
      live: t.is_live !== false,
    };
  }
  async function fetchDetailsKind(id) {
    const t = await fetchPdp(id);
    if (!t) return null;
    const d = detailsFrom(t);
    storeAux("desc", id, d.description);
    return d;
  }
  async function fetchDesc(id) {
    const t = await fetchPdp(id);
    if (!t) return null;
    const d = detailsFrom(t);
    storeAux("details", id, d);
    return d.description;
  }

  const io = new IntersectionObserver(
    (entries) => {
      for (const e of entries) {
        if (!e.isIntersecting) continue;
        io.unobserve(e.target);
        const id = cardId(e.target.closest("a"));
        if (id) want("photo", id);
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

  // ---------- texto de la tarjeta ----------
  // El bloque de Facebook (precio, título a veces ausente, ubicación) se oculta y se reemplaza por uno
  // propio con la misma estructura en todas las tarjetas: precio (+ rebaja), título y ubicación · fecha.
  const PRICE_RE = /^(\$|US\$|€|£)|^(gratis|free)$/i;
  const nativeBlock = new WeakMap(); // tarjeta -> bloque de texto de Facebook

  function findNativeBlock(a, priceText) {
    const img = a.querySelector("img");
    if (!img) return null;
    const leaves = leafSpans(a);
    const price = leaves.find((s) => (priceText && clean(s.textContent) === priceText) || PRICE_RE.test(clean(s.textContent)));
    if (!price) return null;
    let e = price;
    while (e.parentElement && e.parentElement !== a && !e.parentElement.contains(img)) e = e.parentElement;
    if (!e.parentElement || e === a || e.contains(img)) return null;
    return e;
  }

  const PIN_SVG =
    '<svg viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path fill="currentColor" d="M8 0a5.5 5.5 0 0 0-5.5 5.5C2.5 9.6 8 16 8 16s5.5-6.4 5.5-10.5A5.5 5.5 0 0 0 8 0Zm0 7.8a2.3 2.3 0 1 1 0-4.6 2.3 2.3 0 0 1 0 4.6Z"/></svg>';

  // Precio vigente según la tarjeta de Facebook. El precio anterior (tachado) va anidado dentro del
  // vigente, así que se recorren los textos y se saltea lo tachado.
  function nativePrice(block) {
    const tw = document.createTreeWalker(block, NodeFilter.SHOW_TEXT);
    while (tw.nextNode()) {
      const t = clean(tw.currentNode.textContent);
      if (!PRICE_RE.test(t)) continue;
      let struck = false;
      for (let e = tw.currentNode.parentElement; e && e !== block.parentElement; e = e.parentElement)
        if (getComputedStyle(e).textDecorationLine.includes("line-through")) struck = true;
      if (!struck) return t;
    }
    return "";
  }

  function ensureInfo(a, L) {
    if (!L.title && !L.priceText) return false;
    let block = nativeBlock.get(a);
    if (!block || !block.isConnected || !a.contains(block)) {
      block = findNativeBlock(a, L.priceText);
      if (!block) return false;
      nativeBlock.set(a, block);
    }
    const free = L.price === 0 || /^(gratis|free)$/i.test(L.priceText || "");
    // respaldo: si los datos no traen el precio, usar el que muestra Facebook en la tarjeta
    let priceText = L.priceText;
    if (!priceText && !free) priceText = nativePrice(block);
    if (!priceText && !free) {
      // sin precio no se reemplaza nada: queda el texto de Facebook
      block.classList.remove("fbmp-native-text");
      const old = block.parentElement.querySelector(":scope > .fbmp-info");
      if (old) old.remove();
      return false;
    }
    if (!block.classList.contains("fbmp-native-text")) block.classList.add("fbmp-native-text");
    let box = block.parentElement.querySelector(":scope > .fbmp-info");
    if (!box) {
      box = document.createElement("div");
      box.className = "fbmp-info";
    }
    if (box.previousElementSibling !== block) block.after(box);

    // la rebaja solo si tiene sentido (a veces el "precio anterior" está en otra moneda)
    const off = L.strikeText && L.strike > L.price && L.price > 0 && L.strike <= L.price * 3 ? Math.round((1 - L.price / L.strike) * 100) : 0;
    const province = PROVINCES[L.state] || L.state || "";
    // "Córdoba, Córdoba" -> "Córdoba"
    const place = (L.city && norm(L.city) === norm(province) ? [L.city] : [L.city, province]).filter(Boolean).join(", ");
    const when = ago(L.ct);
    // en propiedades Facebook repite la ubicación como subtítulo: ya está en la última línea
    const subs = (L.subs || []).filter((x) => norm(x) !== norm([L.city, L.state].filter(Boolean).join(", ")));
    const sig = [priceText, free, off, L.strikeText, L.title, place, when, subs.join("|")].join("¦");
    if (box.dataset.sig === sig) return true;
    box.dataset.sig = sig;
    box.textContent = "";

    const price = h("div", "fbmp-info-price");
    price.appendChild(h("span", free ? "fbmp-info-free" : null, free ? "Gratis" : priceText));
    if (off >= 1) {
      price.appendChild(h("s", "fbmp-info-strike", L.strikeText));
      price.appendChild(h("span", "fbmp-info-off", "−" + off + "%"));
    }
    box.appendChild(price);
    if (L.title) box.appendChild(h("div", "fbmp-info-title", clean(L.title)));
    if (subs.length) box.appendChild(h("div", "fbmp-info-subs", subs.join(" · ")));
    if (place || when) {
      const meta = h("div", "fbmp-info-meta");
      if (place) {
        const p = h("span", "fbmp-info-place");
        p.innerHTML = PIN_SVG;
        p.appendChild(h("span", "fbmp-info-place-text", place));
        p.title = place;
        meta.appendChild(p);
      }
      if (place && when) meta.appendChild(h("span", "fbmp-info-dot", "·"));
      if (when) meta.appendChild(h("span", "fbmp-info-when", when));
      box.appendChild(meta);
    }
    return true;
  }

  function leafSpans(a) {
    return [...a.querySelectorAll("span")].filter(
      (s) => !s.firstElementChild && s.textContent.trim() && !s.closest(".fbmp-title-wrap, .fbmp-info")
    );
  }

  function ensureTitle(a, title, priceText) {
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
    // El precio se busca por contenido: la primera línea puede ser una etiqueta sobre la foto
    // ("Recién publicado") y usarla de referencia insertaba el título en otro lugar.
    const price = leaves.find(
      (s) => (priceText && clean(s.textContent) === priceText) || /^(\$|US\$|€|£)|^(gratis|free)$/i.test(clean(s.textContent))
    );
    const loc = leaves[leaves.length - 1];
    if (!price || price === loc) return;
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
  const OPENS = [
    ["quick", "Vista rápida", "Abrir las publicaciones en un diálogo, sin salir de la búsqueda (Ctrl+clic abre la página)"],
    ["page", "Página", "Abrir las publicaciones en la página de Facebook, como siempre"],
  ];
  const DUPS = [
    ["group", "Agrupar", "Mostrar una sola tarjeta por publicación repetida del mismo vendedor"],
    ["show", "Mostrar", "Mostrar todas las repeticiones, marcadas"],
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

  function ensurePanel(show, tokens, hidden, checking, dupHidden) {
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
        makeSection("strict", "Búsqueda estricta", STRICT_MODES, (v) => {
          strictMode = v;
          store.set(LS_STRICT, v);
          schedule();
        })
      );
      panelEl.appendChild(
        makeSection("dup", "Repetidas", DUPS, (v) => {
          dupMode = v;
          store.set(LS_DUP, v);
          schedule();
        })
      );
      panelEl.appendChild(
        makeSection("open", "Al abrir una publicación", OPENS, (v) => {
          openMode = v;
          store.set(LS_OPEN, v);
          schedule();
        })
      );
      const st = document.createElement("div");
      st.className = "fbmp-stats";
      st.innerHTML = '<span class="fbmp-stats-text"></span><button type="button" class="fbmp-stats-clear">Vaciar caché</button>';
      st.querySelector(".fbmp-stats-clear").addEventListener("click", (e) => {
        clearCache();
        e.currentTarget.textContent = "✓ Caché vaciada";
        setTimeout(() => location.reload(), 600); // volver a armar la página sin nada guardado
      });
      st.title = "Pedidos que la extensión le hizo hoy a Facebook (fotos sin recorte y descripciones) y cuántos datos salieron de la caché en esta pestaña";
      panelEl.appendChild(st);
    }
    // si se creó antes que la barra lateral quedó flotando: reubicarlo apenas aparezca el buscador
    if (!panelEl.isConnected || panelEl.classList.contains("fbmp-floating")) placePanel();
    const sec = (k) => panelEl.querySelector('[data-section="' + k + '"]');
    syncSection(sec("scope"), currentScope());
    const strictSec = sec("strict");
    strictSec.hidden = !tokens;
    const parts = [];
    if (strictMode && hidden) parts.push(hidden + " ocultas");
    if (strictMode === 2 && checking) parts.push("revisando " + checking + "…");
    syncSection(strictSec, strictMode, parts.join(" · "));
    syncSection(sec("dup"), dupMode, dupHidden ? dupHidden + " agrupadas" : "");
    syncSection(sec("open"), openMode);
    const st = panelEl.querySelector(".fbmp-stats-text");
    const stTxt = "Pedidos a Facebook hoy: " + requestsToday() + " · desde caché: " + stats.cacheHits;
    if (st.textContent !== stTxt) st.textContent = stTxt;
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

  // ---------- filtro por provincia ----------
  // Fila de chips arriba de la grilla, con la cantidad de publicaciones de cada provincia.
  // Filtra ocultando celdas (como la búsqueda estricta), así la página queda corta y Facebook
  // sigue cargando resultados solo. (Reordenar la grilla en grupos la alargaba y la carga se frenaba.)
  let provFilter = null; // clave de provincia elegida, o null = todas
  let chipsEl = null;

  function provName(key) {
    if (key === "?") return "Sin ubicación";
    return PROVINCES[key] || key;
  }

  // Cantidad por provincia de lo que se vería sin el filtro (respeta búsqueda estricta y repetidas).
  function provinceCounts(tokens) {
    const counts = new Map();
    let total = 0;
    for (const id of searchIds) {
      const L = listings.get(id);
      if (!L || strictState(id, L, tokens) === "hide") continue;
      const d = dupOf.get(id);
      if (d && dupMode === "group" && d.primary !== id) continue;
      const key = L.state || "?";
      counts.set(key, (counts.get(key) || 0) + 1);
      total++;
    }
    return { counts, total };
  }

  function ensureChips(grid, tokens) {
    if (!grid) return;
    const { counts, total } = provinceCounts(tokens);
    const show = counts.size > 1 || provFilter;
    if (!chipsEl) {
      chipsEl = document.createElement("div");
      chipsEl.className = "fbmp-chips";
      chipsEl.setAttribute("role", "toolbar");
      chipsEl.setAttribute("aria-label", "Filtrar por provincia");
      chipsEl.addEventListener("click", (e) => {
        const b = e.target.closest(".fbmp-chip");
        if (!b) return;
        provFilter = b.dataset.key || null;
        schedule();
        // volver al principio de los resultados para ver lo filtrado
        const top = chipsEl.getBoundingClientRect().top + scrollY - 70;
        if (scrollY > top) window.scrollTo({ top, behavior: "smooth" });
      });
    }
    if (chipsEl.nextElementSibling !== grid) grid.before(chipsEl);
    chipsEl.hidden = !show;
    if (!show) return;
    const items = [["", "Todas", total]].concat(
      [...counts.entries()].sort((a, b) => b[1] - a[1] || provName(a[0]).localeCompare(provName(b[0]))).map(([k, n]) => [k, provName(k), n])
    );
    if (provFilter && !counts.has(provFilter)) items.push([provFilter, provName(provFilter), 0]);
    const sig = items.map((i) => i.join(":")).join("|") + "#" + (provFilter || "");
    if (chipsEl.dataset.sig === sig) return;
    chipsEl.dataset.sig = sig;
    chipsEl.textContent = "";
    for (const [key, name, n] of items) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "fbmp-chip";
      b.dataset.key = key;
      const on = (provFilter || "") === key;
      if (on) b.classList.add("fbmp-on");
      b.setAttribute("aria-pressed", String(on));
      b.append(document.createTextNode(name + " "), h("span", "fbmp-chip-n", String(n)));
      chipsEl.appendChild(b);
    }
  }

  // ---------- ciclo principal ----------
  let lastHref = "";
  let lastSearchKey = "";
  function checkRoute() {
    if (location.href === lastHref) return;
    lastHref = location.href;
    const m = location.pathname.match(/^\/marketplace\/item\/(\d+)/);
    if (m) {
      markSeen(m[1]);
      closeDupDialog(); // se abrió una publicación desde el diálogo
      closeQuickView(true);
    } else {
      // búsqueda distinta: empezar de cero (abrir y cerrar una publicación no cuenta)
      const key = location.pathname + location.search;
      if (key !== lastSearchKey) {
        lastSearchKey = key;
        provFilter = null;
        searchIds = new Set();
        dupOf = new Map();
        suspicious = new Set();
        closeDupDialog();
      }
    }
    schedule();
  }

  function process() {
    if (!location.pathname.startsWith("/marketplace")) {
      ensurePanel(false);
      return;
    }
    harvestScripts();
    const isSearch = /^\/marketplace\/.*search/.test(location.pathname);
    const tokens = searchTokens();
    let hidden = 0;
    let checking = 0;
    let dupHidden = 0;
    let grid = null;
    const anchors = document.querySelectorAll('a[href*="/marketplace/item/"]');
    if (isSearch) {
      for (const a of anchors) {
        const id = cardId(a);
        const L = id && listings.get(id);
        if (!L) continue;
        remember(id, L);
        if (!searchIds.has(id)) {
          searchIds.add(id);
          dupDirty = true;
        }
      }
      if (dupDirty) computeDups();
      if (histDirty.size) flushHistory();
    }
    for (const a of anchors) {
      if (!a.querySelector("img")) continue;
      const id = cardId(a);
      if (!id) continue;
      if (!a.classList.contains("fbmp-card")) a.classList.add("fbmp-card");
      const isSeen = seen.has(id);
      if (a.classList.contains("fbmp-seen") !== isSeen) a.classList.toggle("fbmp-seen", isSeen);
      const info = listings.get(id);
      if (info && !ensureInfo(a, info)) ensureTitle(a, info.title, info.priceText);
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
        const d = isSearch ? dupOf.get(id) : null;
        const dupHide = !!(d && dupMode === "group" && d.primary !== id);
        const stacked = !!(d && dupMode === "group" && d.primary === id);
        if (dupHide && !hide) dupHidden++;
        if (cell.classList.contains("fbmp-dup-hidden") !== dupHide) cell.classList.toggle("fbmp-dup-hidden", dupHide);
        ensureStack(cell, a, stacked);
        ensureBadges(cell, isSearch ? dupBadges(id, info) : []);
        const provHide = !!(isSearch && provFilter && info && (info.state || "?") !== provFilter);
        if (cell.classList.contains("fbmp-prov-hidden") !== provHide) cell.classList.toggle("fbmp-prov-hidden", provHide);
        if (!grid && isSearch) grid = cell.parentElement;
      }
    }
    if (isSearch) ensureChips(grid, tokens);
    else if (chipsEl) chipsEl.hidden = true;
    ensurePanel(isSearch, tokens, hidden, checking, dupHidden);
  }

  // "show" | "hide" | "checking"
  function strictState(id, info, tokens) {
    if (!strictMode || !tokens || !info) return "show";
    const title = norm(info.title);
    if (tokens.every((t) => title.includes(t))) return "show";
    if (strictMode === 1) return "hide";
    if (!descriptions.has(id)) {
      want("desc", id);
      return "checking";
    }
    const desc = descriptions.get(id);
    if (desc === null) return "show"; // no se pudo leer: ante la duda, se muestra
    const text = title + " " + norm(desc);
    return tokens.every((t) => text.includes(t)) ? "show" : "hide";
  }

  // ---------- publicaciones repetidas ----------
  // Heurísticas (las fotos no sirven: cada vez que alguien vuelve a publicar, la foto tiene id nuevo):
  //  - mismo vendedor y títulos casi iguales (≥60% de palabras en común), o
  //  - mismo vendedor, mismo precio y títulos parecidos (≥40%);
  //  - vendedores distintos con el mismo título (4+ palabras) y el mismo precio: aviso sospechoso.
  // Además se guarda por 3 días qué publicó cada vendedor, para avisar "ya viste una igual"
  // aunque la hayas abierto en otra búsqueda u otro día.
  const STOP = new Set(
    ("vendo vende venta vendemos permuto permuta permutas o y a al de del la el lo los las un una en con por para sin " +
      "muy mas hoy ya urgente urge liquido oportunidad excelente impecable buen buenisimo estado unico dueno full " +
      "precio charlable escucho ofertas oferta")
      .split(" ")
  );
  const tokCache = new Map();
  function titleTokens(title) {
    let t = tokCache.get(title);
    if (!t) {
      t = new Set(
        norm(title)
          .replace(/[^a-z0-9 ]+/g, " ")
          .split(" ")
          .filter((w) => w.length >= 2 && !STOP.has(w))
      );
      tokCache.set(title, t);
    }
    return t;
  }
  function jaccard(a, b) {
    if (!a.size && !b.size) return 1;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    return inter / (a.size + b.size - inter);
  }
  // x, y: { title, price } del mismo vendedor
  function sameListing(x, y) {
    const j = jaccard(titleTokens(x.title), titleTokens(y.title));
    if (j >= 0.6) return true;
    return x.price > 0 && x.price === y.price && j >= 0.4;
  }

  let searchIds = new Set(); // publicaciones de la búsqueda actual (aunque Facebook ya no las dibuje)
  let dupOf = new Map(); // id -> { key, primary, members }
  let suspicious = new Set();
  let dupDirty = false;

  function computeDups() {
    dupDirty = false;
    const bySeller = new Map();
    for (const id of searchIds) {
      const L = listings.get(id);
      if (!L || !L.seller) continue;
      if (!bySeller.has(L.seller)) bySeller.set(L.seller, []);
      bySeller.get(L.seller).push(id);
    }
    const next = new Map();
    for (const ids of bySeller.values()) {
      if (ids.length < 2) continue;
      const parent = new Map(ids.map((i) => [i, i]));
      const find = (i) => {
        while (parent.get(i) !== i) i = parent.get(i);
        return i;
      };
      for (let a = 0; a < ids.length; a++)
        for (let b = a + 1; b < ids.length; b++)
          if (sameListing(listings.get(ids[a]), listings.get(ids[b]))) parent.set(find(ids[a]), find(ids[b]));
      const groups = new Map();
      for (const i of ids) {
        const r = find(i);
        if (!groups.has(r)) groups.set(r, []);
        groups.get(r).push(i);
      }
      for (const g of groups.values()) {
        if (g.length < 2) continue;
        g.sort((x, y) => (listings.get(y).ct || 0) - (listings.get(x).ct || 0)); // la más nueva primero
        const c = { key: g.slice().sort().join(","), primary: g[0], members: g };
        for (const i of g) next.set(i, c);
      }
    }
    // mismo aviso exacto publicado por vendedores distintos
    const byText = new Map();
    for (const id of searchIds) {
      const L = listings.get(id);
      if (!L || !L.price || !L.seller) continue;
      const tk = titleTokens(L.title);
      if (tk.size < 4) continue;
      const k = [...tk].sort().join(" ") + "|" + L.price;
      if (!byText.has(k)) byText.set(k, []);
      byText.get(k).push(id);
    }
    const sus = new Set();
    for (const ids of byText.values())
      if (new Set(ids.map((i) => listings.get(i).seller)).size > 1) for (const i of ids) sus.add(i);
    dupOf = next;
    suspicious = sus;
  }

  // --- historial por vendedor (caché de 3 días) ---
  const HIST_TTL = 3 * DAY;
  const sellerHist = new Map(); // vendedor -> Map(id -> { title, price, ct, at })
  const histRequested = new Set();
  let histBuf = [];
  let histTimer = 0;

  function loadHistory(seller) {
    if (histRequested.has(seller)) return;
    histRequested.add(seller);
    histBuf.push(seller);
    if (!histTimer)
      histTimer = setTimeout(async () => {
        histTimer = 0;
        const batch = histBuf;
        histBuf = [];
        const data = await cacheGet(batch.map((s) => "c:s:" + s));
        for (const s of batch) {
          const entry = data["c:s:" + s];
          if (!fresh(entry) || !Array.isArray(entry.v)) continue;
          const h = sellerHist.get(s) || new Map();
          for (const e of entry.v) if (!h.has(e.id)) h.set(e.id, e);
          sellerHist.set(s, h);
        }
        schedule();
      }, 200);
  }

  const histDirty = new Set();
  function remember(id, L) {
    if (!L.seller) return;
    loadHistory(L.seller);
    const h = sellerHist.get(L.seller) || new Map();
    if (!h.has(id)) {
      h.set(id, { id, title: L.title, price: L.price, ct: L.ct, at: Date.now() });
      sellerHist.set(L.seller, h);
      histDirty.add(L.seller);
    }
  }
  function flushHistory() {
    const cutoff = Date.now() - HIST_TTL;
    for (const s of histDirty) {
      const list = [...sellerHist.get(s).values()].filter((e) => e.at > cutoff).slice(-60);
      cacheSet("c:s:" + s, list, HIST_TTL);
    }
    histDirty.clear();
  }

  // ¿El mismo vendedor tiene otra publicación igual que ya abriste?
  function seenTwin(id, L) {
    if (!L || !L.seller || seen.has(id)) return false;
    const h = sellerHist.get(L.seller);
    if (!h) return false;
    for (const e of h.values()) if (e.id !== id && seen.has(e.id) && sameListing(L, e)) return true;
    return false;
  }

  // --- etiquetas sobre la tarjeta ---
  function ensureBadges(cell, items) {
    let box = cell.querySelector(":scope > .fbmp-badges");
    if (!items.length) {
      if (box) box.remove();
      return;
    }
    if (!cell.classList.contains("fbmp-cell")) cell.classList.add("fbmp-cell");
    const sig = items.map((i) => i.cls + ":" + i.text).join("|");
    if (box && box.dataset.sig === sig) return;
    if (!box) {
      box = document.createElement("div");
      box.className = "fbmp-badges";
      cell.appendChild(box);
    }
    box.dataset.sig = sig;
    box.textContent = "";
    for (const it of items) {
      const el = document.createElement(it.onClick ? "button" : "span");
      el.className = "fbmp-badge " + it.cls;
      el.textContent = it.text;
      if (it.title) el.title = it.title;
      if (it.onClick) {
        el.type = "button";
        el._fbmpClick = it.onClick; // lo ejecuta el interceptor de abajo
      }
      box.appendChild(el);
    }
  }

  // Facebook escucha los clics desde la raíz de la página en fase de captura y abre la publicación
  // antes de que el evento llegue a la etiqueta. Se intercepta en window (lo primero que corre) y
  // no se deja pasar ningún evento de mouse/puntero que empiece sobre una etiqueta.
  for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click", "auxclick", "dblclick"]) {
    window.addEventListener(
      type,
      (e) => {
        const t = e.target;
        const badge = t && t.closest && t.closest(".fbmp-badge");
        if (!badge) return;
        e.stopPropagation();
        if (type !== "pointerdown" && type !== "mousedown") e.preventDefault();
        if (type === "click" && badge._fbmpClick) badge._fbmpClick();
      },
      true
    );
  }

  // --- pila de tarjetas: dos "tarjetas" de fondo asomando debajo de la foto principal ---
  function ensureStack(cell, a, on) {
    let layers = cell.querySelectorAll(":scope > .fbmp-stack-layer");
    if (!on) {
      if (layers.length) layers.forEach((l) => l.remove());
      if (cell.classList.contains("fbmp-stacked")) cell.classList.remove("fbmp-stacked");
      return;
    }
    const img = a.querySelector("img");
    if (!img) return;
    const cr = cell.getBoundingClientRect();
    const ir = img.getBoundingClientRect();
    if (!ir.width || !cr.width) return; // celda sin dibujar: se acomoda en la próxima pasada
    if (layers.length !== 2) {
      layers.forEach((l) => l.remove());
      for (const n of [2, 1]) {
        const el = document.createElement("div");
        el.className = "fbmp-stack-layer";
        el.dataset.n = String(n);
        cell.insertBefore(el, cell.firstChild);
      }
      layers = cell.querySelectorAll(":scope > .fbmp-stack-layer");
    }
    if (!cell.classList.contains("fbmp-stacked")) cell.classList.add("fbmp-stacked");
    for (const l of layers) {
      const n = Number(l.dataset.n);
      const css = {
        // asoman por debajo de la foto (dentro de la tarjeta): no tapan la fila de arriba
        top: Math.round(ir.top - cr.top + 5 * n) + "px",
        left: Math.round(ir.left - cr.left + 10 * n) + "px",
        width: Math.round(ir.width - 20 * n) + "px",
        height: Math.round(ir.height) + "px",
      };
      for (const k in css) if (l.style[k] !== css[k]) l.style[k] = css[k];
    }
  }

  // --- diálogo con todas las publicaciones de un grupo ---
  let dialogEl = null;
  function onDialogKey(e) {
    if (e.key === "Escape") closeDupDialog();
  }
  function closeDupDialog() {
    if (!dialogEl) return;
    dialogEl.remove();
    dialogEl = null;
    document.removeEventListener("keydown", onDialogKey, true);
  }
  function ago(ct) {
    if (!ct) return "";
    const days = Math.floor((Date.now() / 1000 - ct) / 86400);
    if (days <= 0) return "hoy";
    if (days === 1) return "ayer";
    if (days < 14) return "hace " + days + " días";
    if (days < 60) return "hace " + Math.round(days / 7) + " semanas";
    if (days < 730) return "hace " + Math.round(days / 30) + " meses";
    return "hace " + Math.round(days / 365) + " años";
  }
  function openDupDialog(c) {
    closeDupDialog();
    const ov = document.createElement("div");
    ov.className = "fbmp-dialog-overlay";
    ov.innerHTML =
      '<div class="fbmp-dialog" role="dialog" aria-modal="true" aria-labelledby="fbmp-dlg-title">' +
      '<div class="fbmp-dialog-head"><h2 id="fbmp-dlg-title"></h2>' +
      '<button type="button" class="fbmp-dialog-close" aria-label="Cerrar">×</button></div>' +
      '<p class="fbmp-dialog-sub">Del mismo vendedor, de la más nueva a la más vieja.</p>' +
      '<ul class="fbmp-dialog-list"></ul></div>';
    ov.querySelector("h2").textContent = c.members.length + " publicaciones iguales";
    const list = ov.querySelector("ul");
    c.members.forEach((id, i) => {
      const L = listings.get(id) || {};
      const li = document.createElement("li");
      const link = document.createElement("a");
      link.className = "fbmp-dlg-item";
      link.href = "/marketplace/item/" + id + "/";
      const thumb = document.createElement("img");
      thumb.className = "fbmp-dlg-thumb";
      thumb.alt = "";
      thumb.loading = "lazy";
      const src = fullPhoto.get(id) || L.photoUri;
      if (src) thumb.src = src;
      const info = document.createElement("div");
      info.className = "fbmp-dlg-info";
      const t = document.createElement("div");
      t.className = "fbmp-dlg-title";
      t.textContent = clean(L.title || "Sin título");
      const p = document.createElement("div");
      p.className = "fbmp-dlg-price";
      p.textContent = L.priceText || "";
      const meta = document.createElement("div");
      meta.className = "fbmp-dlg-meta";
      const place = [L.city, L.state].filter(Boolean).join(", ");
      meta.textContent = [place, ago(L.ct)].filter(Boolean).join(" · ");
      const chips = document.createElement("div");
      chips.className = "fbmp-dlg-chips";
      if (i === 0) chips.insertAdjacentHTML("beforeend", '<span class="fbmp-dlg-chip">Más nueva</span>');
      if (seen.has(id)) chips.insertAdjacentHTML("beforeend", '<span class="fbmp-dlg-chip fbmp-dlg-chip-seen">✓ Visto</span>');
      info.append(t, p, meta, chips);
      link.append(thumb, info);
      li.appendChild(link);
      list.appendChild(li);
    });
    ov.addEventListener("click", (e) => {
      if (e.target === ov || e.target.closest(".fbmp-dialog-close")) closeDupDialog();
    });
    document.addEventListener("keydown", onDialogKey, true);
    document.body.appendChild(ov);
    dialogEl = ov;
    ov.querySelector(".fbmp-dialog-close").focus();
  }

  function dupBadges(id, L) {
    const items = [];
    const d = dupOf.get(id);
    if (d) {
      const others = d.members.length - 1;
      if (dupMode === "show") {
        items.push({ cls: "fbmp-badge-dup", text: "Repetida ×" + d.members.length, title: "El mismo vendedor publicó esto " + d.members.length + " veces" });
      } else if (d.primary === id) {
        items.push({
          cls: "fbmp-badge-dup",
          text: "Ver las " + d.members.length,
          title: "El mismo vendedor publicó esto " + d.members.length + " veces (" + others + (others === 1 ? " repetida" : " repetidas") + "). Mostrando la más nueva.",
          onClick: () => openDupDialog(d),
        });
      }
    }
    if (suspicious.has(id))
      items.push({ cls: "fbmp-badge-warn", text: "⚠ Aviso copiado", title: "Otro vendedor publicó exactamente el mismo título y precio" });
    if (seenTwin(id, L))
      items.push({ cls: "fbmp-badge-twin", text: "↻ Ya viste una igual", title: "El mismo vendedor tiene otra publicación igual que ya abriste" });
    return items;
  }

  // ---------- vista rápida ----------
  // Al tocar una tarjeta la publicación se abre en un diálogo encima de la búsqueda (sin recargarla).
  // Ctrl/Cmd/Shift + clic o clic del medio siguen abriendo la página de Facebook como siempre.
  let qv = null; // { el, id, photos, index, token }
  let lb = null; // visor a pantalla completa
  let qvPushed = false; // hay una entrada de historial propia (para que "Atrás" cierre el diálogo)
  let ignorePop = false;

  const itemUrl = (id) => "/marketplace/item/" + id + "/";

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  // Orden de las tarjetas tal como se ven (respeta "Agrupar por provincia" y lo oculto).
  function visibleOrder() {
    return [...document.querySelectorAll("a.fbmp-card")]
      .filter((a) => {
        const c = gridCell(a);
        return a.offsetParent && (!c || (!c.classList.contains("fbmp-hidden") && !c.classList.contains("fbmp-dup-hidden")));
      })
      .map((a) => ({ id: cardId(a), r: a.getBoundingClientRect() }))
      .sort((x, y) => x.r.top - y.r.top || x.r.left - y.r.left)
      .map((x) => x.id)
      .filter((id, i, arr) => id && arr.indexOf(id) === i);
  }

  const CLOCK_SVG =
    '<svg viewBox="0 0 16 16" width="13" height="13" aria-hidden="true"><path fill="currentColor" d="M8 0a8 8 0 1 0 0 16A8 8 0 0 0 8 0Zm0 14.4A6.4 6.4 0 1 1 8 1.6a6.4 6.4 0 0 1 0 12.8Zm.8-10.4H7.2v4.73l3.7 2.22.8-1.31-2.9-1.73V4Z"/></svg>';

  function buildQuickView() {
    const ov = h("div", "fbmp-qv-overlay");
    ov.innerHTML =
      '<div class="fbmp-qv" role="dialog" aria-modal="true" aria-labelledby="fbmp-qv-title">' +
      '<div class="fbmp-qv-gallery">' +
      '<img class="fbmp-qv-main" alt="">' +
      '<button type="button" class="fbmp-qv-nav fbmp-qv-prev" aria-label="Foto anterior">‹</button>' +
      '<button type="button" class="fbmp-qv-nav fbmp-qv-next" aria-label="Foto siguiente">›</button>' +
      '<div class="fbmp-qv-count"></div>' +
      '<div class="fbmp-qv-zoomhint">Clic para ver en pantalla completa</div>' +
      '<div class="fbmp-qv-thumbs"></div>' +
      "</div>" +
      '<div class="fbmp-qv-side">' +
      '<div class="fbmp-qv-top">' +
      '<button type="button" class="fbmp-qv-btn fbmp-qv-prevlisting" title="Publicación anterior (↑)">‹ Anterior</button>' +
      '<button type="button" class="fbmp-qv-btn fbmp-qv-nextlisting" title="Publicación siguiente (↓)">Siguiente ›</button>' +
      '<span class="fbmp-qv-spacer"></span>' +
      '<button type="button" class="fbmp-qv-close" aria-label="Cerrar (Esc)">×</button>' +
      "</div>" +
      '<div class="fbmp-qv-body"></div>' +
      "</div></div>";
    const q = { el: ov, id: null, photos: [], index: 0, token: 0 };
    ov.addEventListener("click", (e) => {
      const t = e.target;
      if (t === ov || t.closest(".fbmp-qv-close")) return closeQuickView();
      if (t.closest(".fbmp-qv-prev")) return showPhoto(q.index - 1);
      if (t.closest(".fbmp-qv-next")) return showPhoto(q.index + 1);
      if (t.closest(".fbmp-qv-prevlisting")) return stepListing(-1);
      if (t.closest(".fbmp-qv-nextlisting")) return stepListing(1);
      const th = t.closest(".fbmp-qv-thumb");
      if (th) return showPhoto(Number(th.dataset.i));
      if (t.closest(".fbmp-qv-main")) return openLightbox(q.index);
      if (t.closest(".fbmp-qv-refresh")) {
        refreshListing(q.id);
        return renderQuickView(q.id);
      }
      if (t.closest(".fbmp-qv-copy")) {
        const btn = t.closest(".fbmp-qv-copy");
        navigator.clipboard.writeText(location.origin + itemUrl(q.id)).then(() => {
          btn.textContent = "✓ Copiado";
          setTimeout(() => (btn.textContent = "Copiar enlace"), 1500);
        });
        return;
      }
      // enlaces a Facebook (mensaje, perfil, repetidas): cerrar el diálogo y dejar que Facebook navegue
      if (t.closest("a[href]")) closeQuickView(true);
    });
    return q;
  }

  function openQuickView(id) {
    closeDupDialog();
    if (!qv) qv = buildQuickView();
    if (!qv.el.isConnected) {
      document.body.appendChild(qv.el);
      document.documentElement.classList.add("fbmp-noscroll");
      if (!qvPushed) {
        history.pushState({ fbmpQuickView: true }, "", location.href);
        qvPushed = true;
      }
    }
    renderQuickView(id);
  }

  function closeQuickView(navigating) {
    closeLightbox();
    if (!qv || !qv.el.isConnected) return;
    qv.el.remove();
    qv.id = null;
    document.documentElement.classList.remove("fbmp-noscroll");
    if (qvPushed) {
      qvPushed = false;
      if (!navigating) {
        ignorePop = true; // sacar la entrada propia sin que Facebook se entere
        history.back();
      }
    }
  }

  window.addEventListener(
    "popstate",
    (e) => {
      if (ignorePop) {
        ignorePop = false;
        e.stopImmediatePropagation();
        return;
      }
      if (qv && qv.el.isConnected && qvPushed) {
        // "Atrás" del navegador con el diálogo abierto: cerrarlo y no avisarle a Facebook
        qvPushed = false;
        closeQuickView(true);
        e.stopImmediatePropagation();
      }
    },
    true
  );

  function stepListing(dir) {
    const order = visibleOrder();
    const i = order.indexOf(qv.id);
    const next = order[i + dir];
    if (!next) return;
    renderQuickView(next);
    const a = document.querySelector('a.fbmp-card[href*="/marketplace/item/' + next + '/"]');
    if (a) a.scrollIntoView({ block: "center" }); // así Facebook dibuja las tarjetas que siguen
  }

  function setPhotos(list) {
    qv.photos = list.filter(Boolean);
    const thumbs = qv.el.querySelector(".fbmp-qv-thumbs");
    thumbs.textContent = "";
    if (qv.photos.length > 1)
      qv.photos.forEach((src, i) => {
        const b = h("button", "fbmp-qv-thumb");
        b.type = "button";
        b.dataset.i = String(i);
        b.setAttribute("aria-label", "Foto " + (i + 1));
        const im = h("img");
        im.src = src;
        im.alt = "";
        im.loading = "lazy";
        b.appendChild(im);
        thumbs.appendChild(b);
      });
    showPhoto(Math.min(qv.index, qv.photos.length - 1));
  }

  function showPhoto(i) {
    const n = qv.photos.length;
    if (!n) return;
    qv.index = ((i % n) + n) % n;
    const main = qv.el.querySelector(".fbmp-qv-main");
    if (main.getAttribute("src") !== qv.photos[qv.index]) main.src = qv.photos[qv.index];
    qv.el.querySelector(".fbmp-qv-count").textContent = n > 1 ? qv.index + 1 + " / " + n : "";
    qv.el.querySelectorAll(".fbmp-qv-nav").forEach((b) => (b.hidden = n < 2));
    qv.el.querySelectorAll(".fbmp-qv-thumb").forEach((b, j) => b.classList.toggle("fbmp-on", j === qv.index));
    const on = qv.el.querySelector(".fbmp-qv-thumb.fbmp-on");
    if (on) on.scrollIntoView({ block: "nearest", inline: "nearest" });
    if (lb) lbShow(qv.index);
  }

  function renderQuickView(id) {
    const token = ++qv.token;
    qv.id = id;
    qv.index = 0;
    markSeen(id);
    schedule();
    const L = listings.get(id) || {};
    const D = details.get(id) || null;

    // navegación entre publicaciones
    const order = visibleOrder();
    const pos = order.indexOf(id);
    qv.el.querySelector(".fbmp-qv-prevlisting").disabled = pos <= 0;
    qv.el.querySelector(".fbmp-qv-nextlisting").disabled = pos < 0 || pos >= order.length - 1;

    // fotos: primero lo que ya hay, después la galería completa
    setPhotos([galleries.get(id) ? null : fullPhoto.get(id) || L.photoUri].concat(galleries.get(id) || []));
    getData("gallery", id).then((g) => {
      if (qv.token === token && g && g.length) setPhotos(g);
    });

    fillBody(id, L, D);
    if (!D)
      getData("details", id).then((d) => {
        if (qv.token === token) fillBody(id, L, d, true);
      });
    // adelantar la siguiente para que abra al instante
    const nxt = order[pos + 1];
    if (nxt) {
      want("details", nxt);
      want("gallery", nxt);
    }
    qv.el.querySelector(".fbmp-qv-close").focus({ preventScroll: true });
  }

  function fillBody(id, L, D, loaded) {
    const body = qv.el.querySelector(".fbmp-qv-body");
    body.textContent = "";
    body.scrollTop = 0;
    const title = h("h2", "fbmp-qv-title", clean((D && D.title) || L.title || ""));
    title.id = "fbmp-qv-title";
    body.appendChild(title);

    const priceRow = h("div", "fbmp-qv-price");
    priceRow.appendChild(h("span", null, (D && D.price) || L.priceText || ""));
    if (D && D.strike) priceRow.appendChild(h("s", "fbmp-qv-strike", D.strike));
    body.appendChild(priceRow);

    if (D && (D.sold || D.pending || !D.live))
      body.appendChild(h("div", "fbmp-qv-status", D.sold ? "Vendido" : D.pending ? "Pendiente" : "Ya no está disponible"));

    const place = (D && D.location) || [L.city, L.state].filter(Boolean).join(", ");
    const when = ago((D && D.ct) || L.ct);
    const meta = h("div", "fbmp-qv-meta", [place && "📍 " + place, when && "Publicado " + when].filter(Boolean).join("  ·  "));
    body.appendChild(meta);

    const actions = h("div", "fbmp-qv-actions");
    const msg = h("a", "fbmp-qv-btn fbmp-qv-primary", "Enviar mensaje");
    msg.href = itemUrl(id);
    msg.title = "Abre la publicación en Facebook para escribirle al vendedor";
    const tab = h("a", "fbmp-qv-btn", "Abrir en pestaña nueva");
    tab.href = itemUrl(id);
    tab.target = "_blank";
    tab.rel = "noopener";
    const copy = h("button", "fbmp-qv-btn fbmp-qv-copy", "Copiar enlace");
    copy.type = "button";
    actions.append(msg, tab, copy);
    body.appendChild(actions);

    // cuándo se consultaron estos datos, y cómo volver a pedirlos
    const fr = h("div", "fbmp-qv-fresh");
    const ages = ["details", "gallery"].map((k) => fetchedAt.get(k + ":" + id)).filter(Boolean);
    const clock = h("span", "fbmp-qv-fresh-text");
    clock.innerHTML = CLOCK_SVG;
    clock.appendChild(document.createTextNode(D ? (ages.length ? "Datos consultados " + agoShort(Math.min(...ages)) : "Datos guardados") : "Consultando a Facebook…"));
    clock.title = "Las descripciones se guardan 7 días, los detalles 1 día y las fotos hasta que vence su enlace";
    fr.appendChild(clock);
    if (D) {
      const rb = h("button", "fbmp-qv-refresh", "Actualizar");
      rb.type = "button";
      rb.title = "Volver a pedirle esta publicación a Facebook, sin usar lo guardado";
      fr.appendChild(rb);
    }
    body.appendChild(fr);

    const desc = h("section", "fbmp-qv-section");
    desc.appendChild(h("h3", null, "Descripción"));
    if (D) desc.appendChild(h("div", "fbmp-qv-desc", D.description || "El vendedor no escribió una descripción."));
    else if (loaded) desc.appendChild(h("div", "fbmp-qv-desc fbmp-qv-muted", "No se pudo cargar la descripción."));
    else desc.appendChild(h("div", "fbmp-qv-skeleton"));
    body.appendChild(desc);

    if (D && D.attributes.length) {
      const sec = h("section", "fbmp-qv-section");
      sec.appendChild(h("h3", null, "Detalles"));
      const dl = h("dl", "fbmp-qv-attrs");
      for (const a of D.attributes) dl.append(h("dt", null, a.name), h("dd", null, a.value));
      sec.appendChild(dl);
      body.appendChild(sec);
    }

    if (D && D.seller) {
      const sec = h("section", "fbmp-qv-section");
      sec.appendChild(h("h3", null, "Vendedor"));
      const a = h("a", "fbmp-qv-seller", D.seller.name || "Ver perfil");
      a.href = "/marketplace/profile/" + D.seller.id + "/";
      sec.appendChild(a);
      body.appendChild(sec);
    }

    const cluster = dupOf.get(id);
    if (cluster) {
      const sec = h("section", "fbmp-qv-section");
      sec.appendChild(h("h3", null, "Este vendedor lo publicó " + cluster.members.length + " veces"));
      const ul = h("ul", "fbmp-qv-dups");
      for (const other of cluster.members) {
        if (other === id) continue;
        const O = listings.get(other) || {};
        const li = h("li");
        const b = h("button", "fbmp-qv-duplink", clean(O.title || "Publicación") + (O.priceText ? " · " + O.priceText : "") + (O.ct ? " · " + ago(O.ct) : ""));
        b.type = "button";
        b.addEventListener("click", () => renderQuickView(other));
        li.appendChild(b);
        ul.appendChild(li);
      }
      sec.appendChild(ul);
      body.appendChild(sec);
    }
  }

  // --- visor a pantalla completa: rueda = zoom hacia el cursor, arrastrar = mover, flechas = cambiar ---
  function openLightbox(i) {
    if (!qv || !qv.photos.length) return;
    if (!lb) {
      const el = h("div", "fbmp-lb");
      el.innerHTML =
        '<img class="fbmp-lb-img" alt="" draggable="false">' +
        '<button type="button" class="fbmp-lb-nav fbmp-lb-prev" aria-label="Foto anterior">‹</button>' +
        '<button type="button" class="fbmp-lb-nav fbmp-lb-next" aria-label="Foto siguiente">›</button>' +
        '<button type="button" class="fbmp-lb-close" aria-label="Cerrar (Esc)">×</button>' +
        '<div class="fbmp-lb-count"></div>' +
        '<div class="fbmp-lb-hint">Rueda para hacer zoom · arrastrá para mover · doble clic para acercar</div>';
      lb = { el, img: el.querySelector("img"), scale: 1, tx: 0, ty: 0, drag: null };
      el.addEventListener("click", (e) => {
        const t = e.target;
        if (t.closest(".fbmp-lb-close")) return closeLightbox();
        if (t.closest(".fbmp-lb-prev")) return showPhoto(qv.index - 1);
        if (t.closest(".fbmp-lb-next")) return showPhoto(qv.index + 1);
        if (t === el && !lb.moved) closeLightbox(); // clic en el fondo
      });
      el.addEventListener("wheel", (e) => {
        e.preventDefault();
        zoomAt(e.clientX, e.clientY, e.deltaY < 0 ? 1.25 : 1 / 1.25);
      }, { passive: false });
      el.addEventListener("dblclick", (e) => {
        if (!e.target.closest(".fbmp-lb-img")) return;
        zoomAt(e.clientX, e.clientY, lb.scale > 1 ? 1 / lb.scale : 2.5);
      });
      lb.img.addEventListener("pointerdown", (e) => {
        if (lb.scale <= 1) return;
        lb.drag = { x: e.clientX, y: e.clientY, tx: lb.tx, ty: lb.ty };
        lb.moved = false;
        lb.img.setPointerCapture(e.pointerId);
        lb.el.classList.add("fbmp-lb-grabbing");
      });
      lb.img.addEventListener("pointermove", (e) => {
        if (!lb.drag) return;
        const dx = e.clientX - lb.drag.x;
        const dy = e.clientY - lb.drag.y;
        if (Math.abs(dx) + Math.abs(dy) > 3) lb.moved = true;
        lb.tx = lb.drag.tx + dx;
        lb.ty = lb.drag.ty + dy;
        lbApply();
      });
      const endDrag = () => {
        lb.drag = null;
        lb.el.classList.remove("fbmp-lb-grabbing");
        setTimeout(() => (lb.moved = false), 0);
      };
      lb.img.addEventListener("pointerup", endDrag);
      lb.img.addEventListener("pointercancel", endDrag);
    }
    document.body.appendChild(lb.el);
    lbShow(i);
  }
  function closeLightbox() {
    if (lb && lb.el.isConnected) lb.el.remove();
  }
  function lbShow(i) {
    if (!lb || !lb.el.isConnected) return;
    const n = qv.photos.length;
    lb.img.src = qv.photos[i];
    lb.scale = 1;
    lb.tx = lb.ty = 0;
    lbApply();
    lb.el.querySelector(".fbmp-lb-count").textContent = n > 1 ? i + 1 + " / " + n : "";
    lb.el.querySelectorAll(".fbmp-lb-nav").forEach((b) => (b.hidden = n < 2));
  }
  function zoomAt(x, y, factor) {
    const next = Math.min(8, Math.max(1, lb.scale * factor));
    const k = next / lb.scale;
    // mantener quieto el punto bajo el cursor
    lb.tx -= (x - (innerWidth / 2 + lb.tx)) * (k - 1);
    lb.ty -= (y - (innerHeight / 2 + lb.ty)) * (k - 1);
    lb.scale = next;
    if (next === 1) lb.tx = lb.ty = 0;
    lbApply();
  }
  function lbApply() {
    lb.img.style.transform = "translate(" + lb.tx + "px," + lb.ty + "px) scale(" + lb.scale + ")";
    lb.el.classList.toggle("fbmp-lb-zoomed", lb.scale > 1);
  }

  // Teclado: el visor primero, después el diálogo.
  document.addEventListener(
    "keydown",
    (e) => {
      if (!qv || !qv.el.isConnected) return;
      const lbOpen = lb && lb.el.isConnected;
      let used = true;
      if (e.key === "Escape") lbOpen ? closeLightbox() : closeQuickView();
      else if (e.key === "ArrowLeft") showPhoto(qv.index - 1);
      else if (e.key === "ArrowRight") showPhoto(qv.index + 1);
      else if (!lbOpen && e.key === "ArrowUp" && !e.target.closest("input,textarea")) stepListing(-1);
      else if (!lbOpen && e.key === "ArrowDown" && !e.target.closest("input,textarea")) stepListing(1);
      else used = false;
      if (used) {
        e.preventDefault();
        e.stopPropagation();
      }
    },
    true
  );

  // Clic en una tarjeta: vista rápida en lugar de ir a la página (salvo con modificadores).
  window.addEventListener(
    "click",
    (e) => {
      if (openMode !== "quick" || e.button !== 0 || e.ctrlKey || e.metaKey || e.shiftKey || e.altKey) return;
      const a = e.target && e.target.closest && e.target.closest("a.fbmp-card");
      if (!a || e.target.closest(".fbmp-badge")) return;
      const id = cardId(a);
      if (!id) return;
      e.preventDefault();
      e.stopPropagation();
      openQuickView(id);
    },
    true
  );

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
