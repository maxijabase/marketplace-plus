// Marketplace Plus — corre en el contexto de la página (world: MAIN) desde document_start.
// Lee los datos que Facebook ya descarga (JSON embebido + /api/graphql/ + /ajax/route-definition/)
// y mejora la grilla nativa sin reemplazarla.
(() => {
  if (window.__fbmpLoaded) return;
  window.__fbmpLoaded = true;

  const LS_SEEN = "fbmp:seen";
  const LS_STRICT = "fbmp:strict";
  const LS_PDP = "fbmp:pdp";
  const LS_MEDIA = "fbmp:media";
  const LS_SCOPE = "fbmp:scope";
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
  let scopePref = "near"; // "near" = radio de Facebook, "country" = todo el país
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
    mediaDocId = store.get(LS_MEDIA, null) || mediaDocId;
    scopePref = store.get(LS_SCOPE, "near") === "country" ? "country" : "near";
    dupMode = store.get(LS_DUP, "group") === "show" ? "show" : "group";
    openMode = store.get(LS_OPEN, "quick") === "page" ? "page" : "quick";
  }

  document.addEventListener("fbmp:load", (e) => {
    try {
      const data = JSON.parse(e.detail);
      // contador de pedidos: otra pestaña (o un aviso atrasado de esta) no puede hacerlo retroceder
      const mine = mem[LS_STATS];
      const theirs = data[LS_STATS];
      if (mine && theirs && mine.day === theirs.day && mine.n > theirs.n) delete data[LS_STATS];
      Object.assign(mem, data);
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
  const listings = new Map(); // id -> { title, price, state, seller, ct, at... } (at: cuándo llegó)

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
      at: Date.now(),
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
          at: Date.now(),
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
    for (const line of txt.split("\n")) {
      if (!hasListings(line)) continue;
      try {
        harvest(JSON.parse(line.replace(/^for \(;;\);/, ""))); // en route-definition cada línea trae el prefijo
      } catch {}
    }
    schedule();
  }

  // Al buscar desde el buscador de Marketplace, la primera tanda de resultados no llega por GraphQL
  // sino junto con la definición de la página (/ajax/route-definition/).
  const isRouteUrl = (u) => !!u && u.indexOf("/ajax/") !== -1 && u.indexOf("route-definition") !== -1;
  function harvestRoute(txt) {
    const rm = txt && txt.match(/"filter_radius_km":(\d+)/);
    if (rm) ssrRadius = Number(rm[1]);
    harvestText(txt);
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
  // Facebook pide las páginas siguientes de una búsqueda con 500 km, sin importar el radio elegido.
  // Se corrige el pedido antes de que salga: "Todo el país" usa 3000 km y "Cerca" el de la primera
  // página. (La primera página la arma el servidor, con un tope de 500 km que no se puede cambiar.)
  function rewriteRequest(body) {
    if (typeof body !== "string" || body.indexOf(SEARCH_PAGINATION) === -1) return body;
    const radius = currentScope() === "country" ? COUNTRY_RADIUS : nearRadius();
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
      if (name === MEDIA_NAME && p.get("doc_id") && p.get("doc_id") !== mediaDocId) {
        mediaDocId = p.get("doc_id");
        store.set(LS_MEDIA, mediaDocId);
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
    if (isRouteUrl(this.__fbmpUrl))
      this.addEventListener("load", () => {
        try {
          if (this.responseType === "" || this.responseType === "text") harvestRoute(this.responseText);
        } catch {}
      });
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
      } else if (isRouteUrl(url)) {
        p.then((r) => r.clone().text().then(harvestRoute)).catch(() => {});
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
    // api: qué consulta usa. Si una falla, espera solo esa (ver pump).
    photo: { api: "media", mem: fullPhoto, prefix: "c:p:", fetch: (id) => fetchPhoto(id), ttl: (v) => (v ? photoTtl(v) : DAY) },
    gallery: {
      api: "media",
      mem: galleries,
      prefix: "c:g:",
      fetch: (id) => fetchGallery(id),
      ttl: (v) => (v && v.length ? Math.min(...v.map(photoTtl)) : DAY),
    },
    desc: { api: "pdp", mem: descriptions, prefix: "c:d:", fetch: (id) => fetchDesc(id), ttl: (v) => (v ? 7 * DAY : DAY) },
    // el precio y el estado cambian: el detalle se guarda menos tiempo que la descripción
    details: { api: "pdp", mem: details, prefix: "c:v:", fetch: (id) => fetchDetailsKind(id), ttl: () => DAY },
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
  function forget(kind, id) {
    const k = kind + ":" + id;
    KINDS[kind].mem.delete(id);
    known.delete(k);
    fetchedAt.delete(k);
    bypass.add(k);
  }
  function refreshListing(id) {
    for (const kind in KINDS) forget(kind, id);
    strictDone.delete(id);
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
    strictDone.clear();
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
  const backoff = { media: { until: 0, streak: 0 }, pdp: { until: 0, streak: 0 } };
  let pumpTimer = 0;

  function pumpLater(ms) {
    if (!pumpTimer) pumpTimer = setTimeout(() => ((pumpTimer = 0), pump()), ms);
  }

  function pump() {
    if (!netQueue.length) return;
    if (!tplBody) return pumpLater(500); // todavía no hay un pedido de Facebook para copiar la sesión
    if (document.hidden) return; // se retoma en visibilitychange
    const now = Date.now();
    if (netActive >= MAX_PARALLEL) return;
    const wait = lastStart + MIN_GAP_MS - now;
    if (wait > 0) return pumpLater(wait);
    // el primero de la cola cuya consulta no esté en espera por errores
    const at = netQueue.findIndex((j) => now >= backoff[KINDS[j.kind].api].until);
    if (at < 0) return pumpLater(Math.max(100, Math.min(...netQueue.map((j) => backoff[KINDS[j.kind].api].until)) - now));
    const job = netQueue.splice(at, 1)[0];
    const K = KINDS[job.kind];
    const B = backoff[K.api];
    if (K.mem.has(job.id)) return pump(); // llegó de yapa con otro pedido
    lastStart = now;
    netActive++;
    countRequest();
    K.fetch(job.id)
      .then((v) => {
        B.streak = 0;
        fetchedAt.set(job.kind + ":" + job.id, Date.now());
        bypass.delete(job.kind + ":" + job.id);
        setMem(job.kind, job.id, v);
        if (v === null) cacheSet(K.prefix + job.id, null, 10 * MIN); // falló: reintentar en un rato
        else cacheSet(K.prefix + job.id, v, K.ttl(v));
      })
      .catch((err) => {
        if (err instanceof FbError || (err && err.name === "TypeError")) {
          // Facebook falló o limitó: esperar cada vez más antes de seguir (2 s, 4 s, 8 s… hasta 2 min)
          B.streak++;
          B.until = Date.now() + Math.min(2 * MIN, 1000 * 2 ** B.streak);
          if (++job.tries < MAX_TRIES)
            return priority.has(job.kind + ":" + job.id) ? netQueue.unshift(job) : netQueue.push(job);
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
    // Facebook puede avisar un error de tres formas: { error }, { errors } o { data: {...null}, errors }
    if (j && j.error) throw new FbError(j.errorSummary || String(j.error));
    const page = j && j.data && j.data.viewer && j.data.viewer.marketplace_product_details_page;
    const target = (page && page.target) || null;
    if (!target && j && j.errors && j.errors.length) throw new FbError(j.errors[0] && j.errors[0].message);
    return target;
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

  // Palabras para la búsqueda estricta: sin tildes ni signos, y separando letras de números, así
  // "F-100", "F100" y "f 100" son lo mismo.
  const ALIAS = { vw: "volkswagen", chevy: "chevrolet" };
  function strictWords(text) {
    return norm(text)
      .replace(/([a-z])(?=\d)|(\d)(?=[a-z])/g, "$1$2 ")
      .replace(/[^a-z0-9]+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean)
      .map((w) => ALIAS[w] || w);
  }
  // Palabras enteras ("gol" no es "golf"), aceptando singular y plural.
  function hasWord(set, w) {
    if (set.has(w)) return true;
    if (/\d/.test(w) || w.length < 3) return false;
    if (set.has(w + "s") || set.has(w + "es")) return true;
    return w.length > 3 && ((w.endsWith("s") && set.has(w.slice(0, -1))) || (w.endsWith("es") && set.has(w.slice(0, -2))));
  }
  const SMALL = new Set("de del la el los las para con en y un una".split(" "));

  const isSearchPath = () => /^\/marketplace\/.*search/.test(location.pathname);
  // páginas con grilla de publicaciones (portada, categorías, búsqueda), no las de gestión ni una publicación
  const isGridPath = () =>
    /^\/marketplace(\/|$)/.test(location.pathname) &&
    !/^\/marketplace\/(item|you|inbox|create|profile|notifications|status|selling|buying|saved|help|edit)(\/|$)/.test(location.pathname);

  function searchQuery() {
    return isSearchPath() ? norm(new URLSearchParams(location.search).get("query") || "") : "";
  }
  function searchTokens() {
    const all = strictWords(searchQuery());
    const t = all.filter((w) => !SMALL.has(w));
    return t.length ? t : all.length ? all : null;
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

  const isFree = (L) => L.price === 0 || /^(gratis|free)$/i.test(L.priceText || "");
  // % de rebaja, solo si tiene sentido (a veces el "precio anterior" está en otra moneda)
  function discount(L) {
    return L.strikeText && L.strike > L.price && L.price > 0 && L.strike <= L.price * 3 ? Math.round((1 - L.price / L.strike) * 100) : 0;
  }
  // "Alta Gracia, Córdoba"; "Córdoba, Córdoba" -> "Córdoba"
  function placeName(city, state) {
    const province = PROVINCES[state] || state || "";
    return (city && norm(city) === norm(province) ? [city] : [city, province]).filter(Boolean).join(", ");
  }

  function ensureInfo(a, L) {
    if (!L.title && !L.priceText) return false;
    let block = nativeBlock.get(a);
    if (!block || !block.isConnected || !a.contains(block)) {
      block = findNativeBlock(a, L.priceText);
      if (!block) return false;
      nativeBlock.set(a, block);
    }
    const free = isFree(L);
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

    const off = discount(L);
    const place = placeName(L.city, L.state);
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
    ["country", "Todo el país", "Facebook empieza con lo más cercano y la extensión sigue con todo el país"],
  ];
  const OPENS = [
    ["quick", "Vista rápida", "Abrir las publicaciones en un diálogo, sin salir de la búsqueda (Ctrl+clic abre la página)"],
    ["page", "Página", "Abrir las publicaciones en la página de Facebook, como siempre"],
  ];
  const DUPS = [
    ["group", "Agrupar", "Mostrar una sola tarjeta por publicación repetida del mismo vendedor"],
    ["show", "Mostrar", "Mostrar todas las repeticiones, marcadas"],
  ];

  // El alcance es una preferencia de la extensión: se mantiene en cada búsqueda nueva. No se usa el
  // radio de la URL, porque Facebook lo limita a 500 km y lo pierde al buscar otra cosa.
  function currentScope() {
    return scopePref === "country" || (urlRadius() || 0) >= COUNTRY_RADIUS ? "country" : "near";
  }
  function nearRadius() {
    const r = urlRadius();
    return r && r < COUNTRY_RADIUS ? r : ssrRadius;
  }

  function setScope(scope) {
    if (scope === currentScope()) return;
    scopePref = scope;
    store.set(LS_SCOPE, scope);
    const u = new URL(location.href);
    if ((urlRadius() || 0) >= COUNTRY_RADIUS) u.searchParams.delete("radius");
    // rearmar la búsqueda desde cero, dando tiempo a que se guarde la preferencia
    setTimeout(() => (u.href === location.href ? location.reload() : location.assign(u.href)), 200);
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

  const plural = (n, one, many) => n + " " + (n === 1 ? one : many);

  function ensurePanel(show, isSearch, tokens, view, grid, empty) {
    if (!show) {
      if (panelEl) panelEl.remove();
      panelEl = null;
      return;
    }
    if (!panelEl) {
      panelEl = document.createElement("div");
      panelEl.className = "fbmp-toggle";
      const scope = makeSection("scope", "Alcance", SCOPES, setScope);
      scope.appendChild(h("p", "fbmp-note"));
      panelEl.appendChild(scope);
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
    placePanel(grid);
    const sec = (k) => panelEl.querySelector('[data-section="' + k + '"]');
    // fuera de una búsqueda solo tiene sentido elegir cómo se abren las publicaciones
    const scopeSec = sec("scope");
    scopeSec.hidden = sec("dup").hidden = !isSearch;
    syncSection(scopeSec, currentScope());
    const near = scopeSec.querySelector('[data-value="near"]');
    const nearTxt = "Cerca" + (nearRadius() ? " (" + nearRadius() + " km)" : "");
    if (near.textContent !== nearTxt) near.textContent = nearTxt;
    const note = scopeSec.querySelector(".fbmp-note");
    const noteTxt =
      empty && currentScope() === "country"
        ? "Facebook empieza buscando hasta " + (ssrRadius || 500) + " km y ahí no encontró nada, así que no sigue más lejos. Probá cambiando la ciudad en el filtro de ubicación."
        : "";
    if (note.textContent !== noteTxt) note.textContent = noteTxt;
    const strictSec = sec("strict");
    strictSec.hidden = !tokens;
    const parts = [];
    if (strictMode && view.hidden) parts.push(plural(view.hidden, "oculta", "ocultas"));
    if (strictMode === 2 && view.checking) parts.push("revisando " + view.checking + "…");
    syncSection(strictSec, strictMode, parts.join(" · "));
    syncSection(sec("dup"), dupMode, view.dupHidden ? plural(view.dupHidden, "agrupada", "agrupadas") : "");
    syncSection(sec("open"), openMode);
    const st = panelEl.querySelector(".fbmp-stats-text");
    const stTxt = "Pedidos a Facebook hoy: " + requestsToday() + " · desde caché: " + stats.cacheHits;
    if (st.textContent !== stTxt) st.textContent = stTxt;
  }

  // Debajo del buscador de la barra lateral; si no está a la vista (ventana angosta), arriba de la grilla.
  function placePanel(grid) {
    if (panelEl.isConnected && !panelEl.classList.contains("fbmp-inline") && panelEl.offsetWidth) return;
    const input = [...document.querySelectorAll('input[type="search"], input[type="text"]')].find(
      (i) => i.offsetWidth && /marketplace/i.test((i.getAttribute("aria-label") || "") + " " + (i.getAttribute("placeholder") || ""))
    );
    let anchor = input && (input.closest("label") || input.parentElement);
    // subir hasta un bloque de ancho completo dentro de la barra lateral
    while (anchor && anchor.parentElement && anchor.parentElement.offsetWidth <= anchor.offsetWidth + 40 && anchor.parentElement.children.length === 1) {
      anchor = anchor.parentElement;
    }
    if (anchor && anchor.parentElement) {
      panelEl.classList.remove("fbmp-inline");
      anchor.parentElement.insertBefore(panelEl, anchor.nextSibling);
    } else if (grid && panelEl.parentElement !== grid.parentElement) {
      panelEl.classList.add("fbmp-inline");
      (chipsEl && chipsEl.parentElement === grid.parentElement ? chipsEl : grid).before(panelEl);
    }
  }

  // ---------- filtro por provincia ----------
  // Fila de chips arriba de la grilla, con la cantidad de publicaciones de cada provincia.
  // Filtra ocultando celdas (como la búsqueda estricta), así la página queda corta y Facebook
  // sigue cargando resultados solo. (Reordenar la grilla en grupos la alargaba y la carga se frenaba.)
  let provFilter = null; // clave de provincia elegida, o null = todas
  let chipsEl = null;
  let toTop = false; // recién se eligió una provincia: volver al principio de los resultados

  function provName(key) {
    if (key === "?") return "Sin ubicación";
    return PROVINCES[key] || key;
  }

  const provOf = (id) => (listings.get(id) && listings.get(id).state) || "?";

  // Qué se muestra en esta búsqueda. Primero filtran la estricta y la provincia, y recién entre lo que
  // queda se elige la publicación que representa a cada grupo de repetidas: si se eligiera antes, un
  // aviso podía desaparecer del todo porque su "principal" estaba en otra provincia.
  function buildView(tokens) {
    const v = { state: new Map(), primary: new Map(), counts: new Map(), total: 0, hidden: 0, checking: 0, dupHidden: 0 };
    for (const id of searchIds) {
      const s = strictState(id, listings.get(id), tokens);
      v.state.set(id, s);
      if (s === "hide") v.hidden++;
      if (s === "checking") v.checking++;
    }
    const add = (key) => v.counts.set(key, (v.counts.get(key) || 0) + 1);
    const done = new Set();
    for (const id of searchIds) {
      const d = dupMode === "group" ? dupOf.get(id) : null;
      if (d && done.has(d)) continue;
      if (d) done.add(d);
      const shown = (d ? d.members : [id]).filter((m) => v.state.get(m) === "show");
      if (!shown.length) continue;
      v.total++;
      for (const key of new Set(shown.map(provOf))) add(key);
      if (!d) continue;
      const here = provFilter ? shown.filter((m) => provOf(m) === provFilter) : shown;
      if (!here.length) continue;
      v.primary.set(d, here[0]); // la más nueva de las que pasan los filtros
      v.dupHidden += here.length - 1;
    }
    return v;
  }

  function ensureChips(grid, view) {
    if (!grid) return;
    const { counts, total } = view;
    if (!chipsEl) {
      chipsEl = h("div", "fbmp-chips");
      chipsEl.setAttribute("role", "toolbar");
      chipsEl.setAttribute("aria-label", "Filtrar por provincia");
      const row = h("div", "fbmp-chips-row");
      const more = h("button", "fbmp-chips-more", "Ver todas");
      more.type = "button";
      chipsEl.append(row, more);
      chipsEl.addEventListener("click", (e) => {
        const b = e.target.closest(".fbmp-chip");
        if (b) {
          provFilter = b.dataset.key || null;
          toTop = true;
          chipsEl.classList.remove("fbmp-open");
        } else if (e.target.closest(".fbmp-chips-more")) chipsEl.classList.toggle("fbmp-open");
        else return;
        chipsEl.dataset.sig = "";
        schedule();
      });
      chipsEl.addEventListener("pointerleave", schedule); // al salir se reordena, si hacía falta
    }
    if (chipsEl.nextElementSibling !== grid) grid.before(chipsEl);
    const show = counts.size > 1 || !!provFilter;
    if (chipsEl.hidden === show) chipsEl.hidden = !show;
    if (!show) return;
    const row = chipsEl.firstChild;
    const items = [...counts].sort((a, b) => b[1] - a[1] || provName(a[0]).localeCompare(provName(b[0])));
    if (provFilter && !counts.has(provFilter)) items.push([provFilter, 0]);
    items.unshift(["", total]);
    const sig = items.join("|") + "#" + (provFilter || "") + "#" + chipsEl.clientWidth;
    if (chipsEl.dataset.sig === sig) return;
    // Los botones se actualizan en el lugar y no cambian de orden con el mouse encima: si no, se
    // corrían justo cuando ibas a tocar uno.
    const frozen = row.childElementCount && (chipsEl.matches(":hover") || chipsEl.querySelector(":focus-visible"));
    const sameOrder = items.length === row.childElementCount && items.every(([k], i) => row.children[i].dataset.key === k);
    const old = new Map([...row.children].map((b) => [b.dataset.key, b]));
    for (const [key, n] of items) {
      let b = old.get(key);
      if (!b) {
        b = h("button", "fbmp-chip", (key ? provName(key) : "Todas") + " ");
        b.type = "button";
        b.dataset.key = key;
        b.appendChild(h("span", "fbmp-chip-n"));
      }
      old.delete(key);
      if (!b.isConnected || (!frozen && !sameOrder)) row.appendChild(b);
      const num = b.querySelector(".fbmp-chip-n");
      if (num.textContent !== String(n)) num.textContent = String(n);
      const on = (provFilter || "") === key;
      b.classList.toggle("fbmp-on", on);
      b.setAttribute("aria-pressed", String(on));
    }
    for (const b of old.values()) b.remove();
    if (!frozen) chipsEl.dataset.sig = sig;
    const open = chipsEl.classList.contains("fbmp-open");
    const more = chipsEl.lastChild;
    more.hidden = !open && row.scrollWidth <= row.clientWidth + 2;
    const moreTxt = open ? "Ver menos" : "Ver todas";
    if (more.textContent !== moreTxt) more.textContent = moreTxt;
    more.setAttribute("aria-expanded", String(open));
    // dejar a la vista la provincia elegida (sin mover la página)
    const on = row.querySelector(".fbmp-on");
    if (on && !open && (on.offsetLeft < row.scrollLeft || on.offsetLeft + on.offsetWidth > row.scrollLeft + row.clientWidth))
      row.scrollLeft = on.offsetLeft - 8;
  }

  // Mientras se revisan descripciones, las publicaciones pendientes están ocultas. Este bloque, al final
  // de la grilla, avisa cuántas faltan y mantiene la página larga para que Facebook no siga cargando
  // resultados más rápido de lo que se pueden revisar.
  let tailEl = null;
  function ensureTail(grid, checking) {
    if (!grid || !checking) {
      if (tailEl && tailEl.isConnected) tailEl.remove();
      return;
    }
    if (!tailEl) {
      tailEl = h("div", "fbmp-tail");
      tailEl.appendChild(h("span", "fbmp-tail-text"));
      tailEl.setAttribute("role", "status");
    }
    if (tailEl.previousElementSibling !== grid) grid.after(tailEl);
    const txt = "Revisando " + plural(checking, "descripción", "descripciones") + "…";
    if (tailEl.firstChild.textContent !== txt) tailEl.firstChild.textContent = txt;
    const height = checking > 12 ? innerHeight + 1200 + "px" : "";
    if (tailEl.style.minHeight !== height) tailEl.style.minHeight = height;
  }

  // ---------- ciclo principal ----------
  let lastHref = "";
  let lastSearchKey = "";
  let lastQuery = "";
  let routeAt = 0; // cuándo empezó la búsqueda actual
  // Al cambiar de búsqueda, las tarjetas de la anterior siguen un rato en pantalla: no hay que contarlas
  // como resultados de la nueva. Se ignoran hasta que aparece alguna distinta (o pasan 4 segundos).
  let stale = null; // Map(tarjeta -> id) de la búsqueda anterior
  let view = null; // último resultado de buildView
  const cellIds = new WeakMap(); // celda de la grilla -> id (Facebook vacía las que salen de pantalla)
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
        // la provincia elegida se mantiene al cambiar un filtro, pero no al buscar otra cosa
        const q = searchQuery();
        if (q !== lastQuery) provFilter = null;
        lastQuery = q;
        routeAt = Date.now();
        stale = new Map([...document.querySelectorAll("a.fbmp-card")].map((a) => [a, cardId(a)]));
        if (!stale.size) stale = null;
        setTimeout(schedule, 4100);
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
    const isSearch = isSearchPath();
    const tokens = searchTokens();
    const anchors = [...document.querySelectorAll('a[href*="/marketplace/item/"]')].filter(
      (a) => a.querySelector("img") && cardId(a) && !a.closest(".fbmp-dialog-overlay, .fbmp-qv-overlay")
    );
    const isStale = (a) => !!stale && stale.get(a) === cardId(a);
    if (stale && (Date.now() - routeAt > 4000 || anchors.some((a) => !isStale(a) && gridCell(a)))) stale = null;
    if (isSearch) {
      for (const a of anchors) {
        const id = cardId(a);
        const L = listings.get(id);
        if (!L || isStale(a)) continue;
        remember(id, L);
        if (!searchIds.has(id)) {
          searchIds.add(id);
          dupDirty = true;
        }
      }
      if (dupDirty) computeDups();
      if (histDirty.size) flushHistory();
    }
    view = buildView(tokens);

    let grid = null;
    for (const a of anchors) {
      const id = cardId(a);
      if (!a.classList.contains("fbmp-card")) a.classList.add("fbmp-card");
      const info = listings.get(id);
      if (info && !ensureInfo(a, info)) ensureTitle(a, info.title, info.priceText);
      setupImage(a, id);
      const cell = gridCell(a);
      const isSeen = seen.has(id);
      if (a.classList.contains("fbmp-seen") !== isSeen) a.classList.toggle("fbmp-seen", isSeen);
      if (a.classList.contains("fbmp-seen-plain") !== (isSeen && !cell)) a.classList.toggle("fbmp-seen-plain", isSeen && !cell);
      if (!cell) continue;
      cellIds.set(cell, id);
      if (!grid) grid = cell.parentElement;
      const d = isSearch && dupMode === "group" ? dupOf.get(id) : null;
      ensureStack(cell, a, !!d && view.primary.get(d) === id);
      const badges = isSearch ? dupBadges(id, info) : [];
      if (isSeen) badges.unshift({ cls: "fbmp-badge-seen", text: "✓ Visto" });
      ensureBadges(cell, badges);
    }
    // Ocultar o mostrar se decide por celda, aunque Facebook la haya vaciado: si no, una publicación
    // oculta mientras se revisaba podía no volver a aparecer nunca.
    if (grid && !stale)
      for (const cell of grid.children) {
        const id = cellIds.get(cell);
        if (!id) continue;
        const s = isSearch ? view.state.get(id) || "show" : "show";
        const d = isSearch && dupMode === "group" ? dupOf.get(id) : null;
        const set = (cls, on) => cell.classList.contains(cls) !== on && cell.classList.toggle(cls, on);
        set("fbmp-hidden", s === "hide");
        set("fbmp-checking", s === "checking");
        set("fbmp-dup-hidden", !!d && view.primary.has(d) && view.primary.get(d) !== id);
        set("fbmp-prov-hidden", isSearch && !!provFilter && (!listings.has(id) || provOf(id) !== provFilter));
      }
    if (isSearch) ensureChips(grid, view);
    else if (chipsEl) chipsEl.hidden = true;
    ensureTail(isSearch ? grid : null, view.checking);
    const empty = isSearch && !anchors.length && Date.now() - routeAt > 4000;
    ensurePanel(isGridPath(), isSearch, tokens, view, grid, empty);
    if (toTop && grid) {
      toTop = false;
      const top = grid.getBoundingClientRect().top + scrollY - 56 - chipsEl.offsetHeight - 12;
      if (scrollY > top) window.scrollTo(0, Math.max(0, top));
    }
    updateListingNav();
  }

  // "show" | "hide" | "checking". El resultado se recuerda mientras no cambien la búsqueda ni el modo.
  const strictDone = new Map(); // id -> "show" | "hide"
  let strictKey = "";
  function strictState(id, info, tokens) {
    if (!strictMode || !tokens || !info) return "show";
    const key = strictMode + ":" + tokens.join(" ");
    if (key !== strictKey) {
      strictKey = key;
      strictDone.clear();
    }
    const done = strictDone.get(id);
    if (done) return done;
    const finish = (s) => (strictDone.set(id, s), s);
    const title = strictWords(info.title);
    const inTitle = new Set(title);
    if (tokens.every((t) => hasWord(inTitle, t))) return finish("show");
    if (strictMode === 1) return finish("hide");
    if (!descriptions.has(id)) {
      want("desc", id);
      return "checking";
    }
    const desc = descriptions.get(id);
    if (desc === null) return "show"; // no se pudo leer: ante la duda, se muestra
    const all = new Set(title.concat(strictWords(desc)));
    return finish(tokens.every((t) => hasWord(all, t)) ? "show" : "hide");
  }

  // ---------- publicaciones repetidas ----------
  // Heurísticas (las fotos no sirven: cada vez que alguien vuelve a publicar, la foto tiene id nuevo):
  //  - mismo vendedor, y un título contiene al otro (salvo errores de tipeo), con precio parecido;
  //  - nunca si difieren en números (año, rodado, motor) o en el lado (izquierda/derecha...): es
  //    peor esconder un auto distinto que mostrar uno repetido;
  //  - vendedores distintos con el mismo título largo y el mismo precio real: aviso sospechoso.
  // Además se guarda por 3 días qué publicó cada vendedor, para avisar "ya viste una igual"
  // aunque la hayas abierto en otra búsqueda u otro día.
  const STOP = new Set(
    ("vendo vende venta vendemos permuto permuta permutas o y a al de del la el lo los las un una en con por para sin " +
      "muy mas hoy ya urgente urge liquido oportunidad excelente impecable buen buenisimo estado unico dueno full " +
      "precio charlable escucho ofertas oferta aprovecha contado efectivo modelo mod")
      .split(" ")
  );
  const tokCache = new Map();
  function titleTokens(title) {
    let t = tokCache.get(title);
    if (!t) {
      if (tokCache.size > 5000) tokCache.clear();
      const s = norm(title)
        .replace(/\d{1,3}([.,]\d{3})+|\d{5,}/g, " ") // importes y kilómetros: cambian entre repeticiones
        .replace(/(\d)[.,](\d)/g, "$1_$2"); // "1.8" es un solo número
      const all = s.split(/[^a-z0-9_]+/).filter(Boolean);
      const isNum = (w) => /\d/.test(w);
      t = {
        words: new Set(all.filter((w) => !isNum(w) && w.length >= 2 && !STOP.has(w))),
        // "96" y "1996" son el mismo año
        nums: new Set(all.filter(isNum).map((w) => (/^[6-9]\d$/.test(w) ? "19" + w : w))),
      };
      tokCache.set(title, t);
    }
    return t;
  }
  const minus = (a, b) => [...a].filter((x) => !b.has(x));
  function jaccard(a, b) {
    if (!a.size && !b.size) return 1;
    let inter = 0;
    for (const x of a) if (b.has(x)) inter++;
    return inter / (a.size + b.size - inter);
  }
  // ¿Se diferencian en una sola letra? ("civic" / "civis")
  function typo(a, b) {
    if (a.length < 4 || Math.abs(a.length - b.length) > 1) return false;
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    return a.slice(i + 1) === b.slice(i + 1) || a.slice(i) === b.slice(i + 1) || a.slice(i + 1) === b.slice(i);
  }
  const SIDES = [
    [/^(izq|izquierd[oa]s?)$/, /^(der|derech[oa]s?)$/],
    [/^(del|delanter[oa]s?)$/, /^(tras|traser[oa]s?)$/],
  ];
  // precio simbólico: $1, $123, $1111, $123456...
  const symbolic = (p) => !p || p < 100 || /^(\d)\1+$/.test(String(p)) || "123456789".startsWith(String(p));
  function similarPrice(p, q) {
    if (p === q || symbolic(p) || symbolic(q)) return true;
    const r = Math.max(p, q) / Math.min(p, q);
    return r <= 1.3 || r >= 100; // ≥100: el mismo precio pasado de dólares a pesos
  }
  // x, y: { title, price } del mismo vendedor
  function sameListing(x, y) {
    if (!similarPrice(x.price, y.price)) return false;
    const a = titleTokens(x.title);
    const b = titleTokens(y.title);
    if (!a.words.size || !b.words.size) return norm(x.title) === norm(y.title);
    if (minus(a.nums, b.nums).length && minus(b.nums, a.nums).length) return false;
    const onlyA = minus(a.words, b.words);
    const onlyB = minus(b.words, a.words);
    for (const [l, r] of SIDES) {
      const has = (list, re) => list.some((w) => re.test(w));
      if ((has(onlyA, l) && has(onlyB, r)) || (has(onlyA, r) && has(onlyB, l))) return false;
    }
    // si los dos tienen palabras propias, solo vale como error de tipeo ("Civic" y "Accord" no son iguales)
    if (onlyA.length && onlyB.length && !(onlyA.length === onlyB.length && onlyA.every((w) => onlyB.some((v) => typo(w, v))))) return false;
    if (onlyA.length && onlyB.length) return true;
    const j = jaccard(a.words, b.words);
    return j >= 0.6 || (x.price > 0 && x.price === y.price && !symbolic(x.price) && j >= 0.4);
  }

  let searchIds = new Set(); // publicaciones de la búsqueda actual (aunque Facebook ya no las dibuje)
  let dupOf = new Map(); // id -> { members } (la que se muestra se elige en buildView, después de filtrar)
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
      // de la más nueva a la más vieja; entra a un grupo solo si es igual a todas las que ya están
      ids.sort((x, y) => (listings.get(y).ct || 0) - (listings.get(x).ct || 0));
      const groups = [];
      for (const i of ids) {
        const g = groups.find((g) => g.every((m) => sameListing(listings.get(m), listings.get(i))));
        if (g) g.push(i);
        else groups.push([i]);
      }
      for (const g of groups) {
        if (g.length < 2) continue;
        const c = { members: g };
        for (const i of g) next.set(i, c);
      }
    }
    // mismo aviso exacto publicado por vendedores distintos
    const byText = new Map();
    for (const id of searchIds) {
      const L = listings.get(id);
      if (!L || symbolic(L.price) || !L.seller) continue;
      const tk = titleTokens(L.title);
      if (tk.words.size + tk.nums.size < 6) continue; // "Volkswagen Gol Trend 2010" puede coincidir de casualidad
      const k = [...tk.words, ...tk.nums].sort().join(" ") + "|" + L.price;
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
  const histLoaded = new Set(); // ya se leyó lo guardado: recién ahí se puede volver a guardar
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
          histLoaded.add(s);
          const entry = data["c:s:" + s];
          if (!fresh(entry) || !Array.isArray(entry.v)) continue;
          // lo guardado primero y lo nuevo después, para que el recorte a 60 saque lo más viejo
          sellerHist.set(s, new Map([...entry.v.map((e) => [e.id, e]), ...(sellerHist.get(s) || [])]));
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
      if (!histLoaded.has(s)) continue; // guardar antes de leer borraba el historial anterior
      const list = [...sellerHist.get(s).values()].filter((e) => e.at > cutoff).slice(-60);
      cacheSet("c:s:" + s, list, HIST_TTL);
      histDirty.delete(s);
    }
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
        // solo el borde que asoma debajo de la foto: no tapa la fila de arriba ni se transparenta
        // cuando la foto está atenuada por "visto"
        top: Math.round(ir.bottom - cr.top) + "px",
        left: Math.round(ir.left - cr.left + 10 * n) + "px",
        width: Math.round(ir.width - 20 * n) + "px",
        height: 5 * n + "px",
      };
      for (const k in css) if (l.style[k] !== css[k]) l.style[k] = css[k];
    }
  }

  // --- comportamiento común de los diálogos ---
  // La página de atrás no scrollea mientras haya uno abierto.
  function lockScroll() {
    document.documentElement.classList.toggle("fbmp-noscroll", !!dialogEl || !!(qv && qv.el.isConnected));
  }
  // Tab da la vuelta dentro del diálogo, sin irse a la página de atrás.
  function trapTab(e, root) {
    const f = [...root.querySelectorAll("a[href], button:not([disabled])")].filter((x) => x.getClientRects().length);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement);
    const next = i < 0 ? 0 : (i + (e.shiftKey ? -1 : 1) + f.length) % f.length;
    e.preventDefault();
    e.stopPropagation();
    f[next].focus();
  }
  // Al cerrar, el foco vuelve a la tarjeta de donde saliste.
  function focusCard(id) {
    const d = dupOf.get(id);
    const at = (d && view && view.primary.get(d)) || id;
    const a = [...document.querySelectorAll("a.fbmp-card")].find((x) => cardId(x) === at);
    if (a) a.focus({ preventScroll: true });
  }

  // --- diálogo con todas las publicaciones de un grupo ---
  let dialogEl = null;
  function onDialogKey(e) {
    if (e.key === "Tab") return trapTab(e, dialogEl);
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    const id = dialogEl.dataset.from;
    closeDupDialog();
    focusCard(id);
  }
  function closeDupDialog() {
    if (!dialogEl) return;
    dialogEl.remove();
    dialogEl = null;
    lockScroll();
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
    ov.dataset.from = c.members[0];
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
      meta.textContent = [placeName(L.city, L.state), ago(L.ct)].filter(Boolean).join(" · ");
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
    lockScroll();
    ov.querySelector(".fbmp-dialog-close").focus();
  }

  function dupBadges(id, L) {
    const items = [];
    const d = dupOf.get(id);
    if (d) {
      const others = d.members.length - 1;
      if (dupMode === "show") {
        items.push({ cls: "fbmp-badge-dup", text: "Repetida ×" + d.members.length, title: "El mismo vendedor publicó esto " + d.members.length + " veces" });
      } else if (view && view.primary.get(d) === id) {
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

  // Orden de las tarjetas tal como se ven, sin las ocultas por algún filtro.
  function visibleOrder() {
    return [...document.querySelectorAll("a.fbmp-card")]
      .filter((a) => a.offsetParent)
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
      // los enlaces a Facebook (mensaje, vendedor) abren otra pestaña: la búsqueda y el diálogo quedan acá
    });
    return q;
  }

  function openQuickView(id) {
    closeDupDialog();
    if (!qv) qv = buildQuickView();
    if (!qv.el.isConnected) {
      document.body.appendChild(qv.el);
      lockScroll();
      if (!qvPushed) {
        history.pushState({ fbmpQuickView: true }, "", location.href);
        qvPushed = true;
      }
    }
    renderQuickView(id);
    qv.el.querySelector(".fbmp-qv-close").focus({ preventScroll: true });
  }

  function closeQuickView(navigating) {
    closeLightbox();
    if (!qv || !qv.el.isConnected) return;
    const id = qv.id;
    qv.el.remove();
    qv.id = null;
    qv.token++; // lo que llegue tarde ya no se dibuja
    lockScroll();
    focusCard(id);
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

  // Lugar de la publicación abierta en la grilla. Una repetida oculta cuenta como la que la representa.
  function listingPos(order) {
    const i = order.indexOf(qv.id);
    if (i >= 0) return i;
    const d = dupOf.get(qv.id);
    return d && view ? order.indexOf(view.primary.get(d)) : -1;
  }
  function updateListingNav() {
    if (!qv || !qv.el.isConnected) return;
    const order = visibleOrder();
    const pos = listingPos(order);
    qv.el.querySelector(".fbmp-qv-prevlisting").disabled = pos <= 0;
    qv.el.querySelector(".fbmp-qv-nextlisting").disabled = pos < 0 || pos >= order.length - 1;
    return pos < 0 ? null : order[pos + 1];
  }

  function stepListing(dir) {
    const order = visibleOrder();
    const i = listingPos(order);
    const next = i < 0 ? null : order[i + dir];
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
    // si la última vez falló, volver a intentar en lugar de mostrar la falla guardada
    for (const kind of ["details", "gallery"]) if (KINDS[kind].mem.get(id) === null) forget(kind, id);
    const L = listings.get(id) || {};
    const D = details.get(id) || null;
    const nxt = updateListingNav();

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
    if (nxt) {
      want("details", nxt);
      want("gallery", nxt);
    }
  }

  function fillBody(id, L, D, loaded) {
    const body = qv.el.querySelector(".fbmp-qv-body");
    body.textContent = "";
    body.scrollTop = 0;
    const title = h("h2", "fbmp-qv-title", clean((D && D.title) || L.title || ""));
    title.id = "fbmp-qv-title";
    body.appendChild(title);

    const priceRow = h("div", "fbmp-qv-price");
    // el precio más reciente: el detalle puede venir de la caché y la grilla haber llegado recién
    const fromGrid = !!L.priceText && (!D || !D.price || (L.at || 0) > (fetchedAt.get("details:" + id) || 0));
    priceRow.appendChild(h("span", null, fromGrid ? (isFree(L) ? "Gratis" : L.priceText) : (D && D.price) || ""));
    const strike = L.price != null ? (discount(L) ? L.strikeText : "") : (D && D.strike) || "";
    if (strike) priceRow.appendChild(h("s", "fbmp-qv-strike", strike));
    body.appendChild(priceRow);

    if (D && (D.sold || D.pending || !D.live))
      body.appendChild(h("div", "fbmp-qv-status", D.sold ? "Vendido" : D.pending ? "Pendiente" : "Ya no está disponible"));

    const [, city, state] = ((D && D.location) || "").match(/^(.*), ([A-Z]{2})$/) || [];
    const place = L.city || L.state ? placeName(L.city, L.state) : city ? placeName(city, state) : (D && D.location) || "";
    const when = ago((D && D.ct) || L.ct);
    const meta = h("div", "fbmp-qv-meta", [place && "📍 " + place, when && "Publicado " + when].filter(Boolean).join("  ·  "));
    body.appendChild(meta);

    const actions = h("div", "fbmp-qv-actions");
    const msg = h("a", "fbmp-qv-btn fbmp-qv-primary", "Enviar mensaje");
    msg.href = itemUrl(id);
    msg.title = "Abre la publicación de Facebook en otra pestaña, para escribirle al vendedor";
    msg.target = "_blank";
    msg.rel = "noopener";
    const copy = h("button", "fbmp-qv-btn fbmp-qv-copy", "Copiar enlace");
    copy.type = "button";
    actions.append(msg, copy);
    body.appendChild(actions);

    // cuándo se consultaron estos datos, y cómo volver a pedirlos
    const fr = h("div", "fbmp-qv-fresh");
    const ages = ["details", "gallery"].map((k) => fetchedAt.get(k + ":" + id)).filter(Boolean);
    const clock = h("span", "fbmp-qv-fresh-text");
    clock.innerHTML = CLOCK_SVG;
    const failed = !D && loaded;
    clock.appendChild(
      document.createTextNode(
        D ? (ages.length ? "Datos consultados " + agoShort(Math.min(...ages)) : "Datos guardados") : failed ? "Facebook no respondió" : "Consultando a Facebook…"
      )
    );
    clock.title = "Las descripciones se guardan 7 días, los detalles 1 día y las fotos hasta que vence su enlace";
    fr.appendChild(clock);
    if (D || failed) {
      const rb = h("button", "fbmp-qv-refresh", failed ? "Reintentar" : "Actualizar");
      rb.type = "button";
      rb.title = "Volver a pedirle esta publicación a Facebook, sin usar lo guardado";
      fr.appendChild(rb);
    }
    body.appendChild(fr);

    const desc = h("section", "fbmp-qv-section");
    desc.appendChild(h("h3", null, "Descripción"));
    if (D) desc.appendChild(h("div", "fbmp-qv-desc", D.description || "El vendedor no escribió una descripción."));
    else if (failed) {
      const p = h("div", "fbmp-qv-desc fbmp-qv-muted", "No se pudo cargar. Probá de nuevo o ");
      const open = h("a", "fbmp-qv-seller", "abrila en Facebook");
      open.href = itemUrl(id);
      open.target = "_blank";
      open.rel = "noopener";
      p.append(open, ".");
      desc.appendChild(p);
    } else desc.appendChild(h("div", "fbmp-qv-skeleton"));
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
      a.target = "_blank";
      a.rel = "noopener";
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
    lb.el.querySelector(".fbmp-lb-close").focus({ preventScroll: true });
  }
  function closeLightbox() {
    if (!lb || !lb.el.isConnected) return;
    lb.el.remove();
    if (qv.el.isConnected) qv.el.querySelector(".fbmp-qv-close").focus({ preventScroll: true });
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
      if (e.altKey || e.ctrlKey || e.metaKey) return; // Alt+← es "Atrás", Ctrl+C copiar, etc.
      const lbOpen = lb && lb.el.isConnected;
      if (e.key === "Tab") return trapTab(e, lbOpen ? lb.el : qv.el);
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
      const a = e.target && e.target.closest && e.target.closest("a.fbmp-card, a.fbmp-dlg-item");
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
    // enterarse del cambio de página en el momento, con las tarjetas anteriores todavía a la vista
    for (const name of ["pushState", "replaceState"]) {
      const orig = history[name];
      history[name] = function () {
        const r = orig.apply(this, arguments);
        try {
          checkRoute();
        } catch {}
        return r;
      };
    }
    setInterval(checkRoute, 400);
    checkRoute();
    schedule();
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start);
  else start();
})();
