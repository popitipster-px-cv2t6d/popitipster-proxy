// POPITIPSTER proxy: solo sirve lo que la app muestra. La clave vive en variables de entorno.
const http = require("http"), https = require("https");
const KEY = process.env.BSD_KEY || "", APP = process.env.APP_TOKEN || "", FD5 = process.env.FD5_KEY || "", AF = process.env.AF_KEY || "", GOAL = process.env.GOAL_KEY || "";
const STRIKER = process.env.STRIKER_KEY || ""; // v58: StrikerAPI (Liga MX: xG, alineaciones, stats reales)
const CF_TOKEN = process.env.CF_AI_TOKEN || "", CF_ACCT = "9268b67a4e48ed7d61f3f156f9832e98", CHAT_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast", CHAT_MAXTOK = 1024, CHAT_PER_MIN = 6, CHAT_PER_DAY = 40, CHAT_GLOBAL_DAY = 300;
const chatHits = new Map(), chatDay = { n: 0, t: Date.now() };
const FD5_HOST = "api.5dollarfootballapi.com";
const SK_HOST = "mcp.strikerapi.com";
const SK_MONTHLY = 400; // tope de seguridad sobre los 500 creditos/mes del plan gratis
const sklog = []; // marcas de tiempo de llamadas upstream a StrikerAPI
function skpost(tool, payload) {
  return new Promise((ok, ko) => {
    const data = Buffer.from(JSON.stringify(payload));
    const rq = https.request({ host: SK_HOST, path: "/v1/" + tool, method: "POST", headers: { "content-type": "application/json", "x-api-key": STRIKER, "content-length": data.length }, timeout: 12000 }, (r) => {
      const ch = []; r.on("data", (c) => ch.push(c));
      r.on("end", () => ok({ code: r.statusCode, body: Buffer.concat(ch) }));
    });
    rq.on("timeout", () => rq.destroy(new Error("timeout")));
    rq.on("error", ko); rq.write(data); rq.end();
  });
}
const FD5_LEAGUES = { "4212821298":1, "4160026622":1, "3405541143":1, "686337048":1, "3614399544":1 };
const fd5log = []; // marcas de tiempo de llamadas upstream a 5d (tope de seguridad)
const AF_HOST = "v3.football.api-sports.io";
const AF_DAILY = 80; // tope de seguridad sobre las 100/dia del plan gratis
const aflog = []; // marcas de tiempo de llamadas upstream a API-Football
const HOST = process.env.UP_HOST || "sports.bzzoiro.com";
const UP_PORT = process.env.UP_PORT ? +process.env.UP_PORT : null, UP_HTTP = process.env.UP_PROTO === "http";
const MAXC = +(process.env.UP_CONC || 4);   // consultas simultaneas a la fuente (global)
const IP_LIMIT = +(process.env.IP_LIMIT || 400); // por IP y minuto (antes 120; los aciertos de cache ya no cuestan a la fuente)
const CACHE_MAX = 3000;
const OK_ORIGIN = /^(null|file:\/\/|https:\/\/popitipster-app\.surge\.sh|https:\/\/popitipster-px-cv2t6d\.github\.io)$/;
const num = "\\d{1,9}";
const ROUTES = [
  { re: /^\/v39\/teamform\/(\d{1,9})$/, ttl: 1800, teamform: true },
  { re: /^\/api\/v2\/events\/live\/$/, ttl: 30 },
  { re: new RegExp("^/api/v2/events/" + num + "/$"), ttl: 30 },
  { re: new RegExp("^/api/v2/events/" + num + "/incidents/$"), ttl: 300 },
  { re: new RegExp("^/api/v2/predictions/\\?limit=(\\d{1,3})&offset=(\\d{1,5})$"), ttl: 300 },
  { re: new RegExp("^/api/v2/events/" + num + "/(odds|stats)/$"), ttl: 300 },
  { re: new RegExp("^/api/v2/events/\\?team_id=" + num + "&status=finished&limit=\\d{1,3}$"), ttl: 600 },
  { re: new RegExp("^/api/v2/events/\\?league_id=" + num + "&status=finished&limit=\\d{1,3}$"), ttl: 600 },
  { re: new RegExp("^/api/v2/teams/" + num + "/squad/$"), ttl: 300 },
  { re: new RegExp("^/api/v2/events/" + num + "/lineups/$"), ttl: 120 },
  { re: new RegExp("^/api/v2/referees/" + num + "/$"), ttl: 21600 },
  { re: new RegExp("^/api/v2/players/" + num + "/stats/\\?league_id=\\d{0,9}(&[a-z_]+=[A-Za-z0-9_.-]{0,20})*$"), ttl: 1800 },
  { re: new RegExp("^/basketball/api/v2/events/\\?league=2&status=(finished|scheduled)&date_from=[0-9-]{10}(&date_to=[0-9-]{10})?&limit=\\d{1,3}(&offset=\\d{1,4})?$"), ttl: 600 },
  { re: new RegExp("^/basketball/api/v2/predictions/\\?league=2&limit=\\d{1,3}$"), ttl: 600 },
  { re: new RegExp("^/basketball/api/v2/standings/\\?league=2$"), ttl: 1800 },
  { re: new RegExp("^/img/team/" + num + "/$"), ttl: 86400, img: true },
  { re: /^\/v35\/5d\/fixtures\/(\d{9,11})\/(\d{9,11})$/, ttl: 21600, fd5: "fixtures" },
  { re: /^\/v35\/5d\/odds\/(\d{9,12})$/, ttl: 21600, fd5: "odds" },
  { re: /^\/v35\/5d\/table\/(\d{9,11})\/(card|corner)$/, ttl: 86400, fd5: "table" },
  { re: /^\/v35\/af\/fixtures\/(\d{1,4})\/(\d{4})\/(\d{4}-\d{2}-\d{2})$/, ttl: 21600, af: "fixtures" },
  { re: /^\/v35\/af\/fixture\/(\d{1,10})$/, ttl: 21600, af: "fixture" },
  { re: /^\/v35\/af\/lineups\/(\d{1,10})$/, ttl: 21600, af: "lineups" },
  { re: /^\/v35\/af\/injuries\/(\d{1,10})$/, ttl: 21600, af: "injuries" },
  { re: /^\/v35\/af\/injuryleague\/(\d{1,4})\/(\d{4})$/, ttl: 86400, af: "injuryleague" },
  { re: /^\/v35\/af\/squad\/(\d{1,10})$/, ttl: 86400, af: "squad" },
  { re: /^\/v35\/af\/topscorers\/(\d{1,4})\/(\d{4})$/, ttl: 86400, af: "topscorers" },
  { re: /^\/v58\/sk\/game\/(\d{5,12})$/, ttl: 1800, sk: "game" },
  { re: /^\/v58\/sk\/lineups\/(\d{5,12})$/, ttl: 1800, sk: "lineups" },
  { re: /^\/v58\/sk\/schedule\/(\d{1,2})$/, ttl: 3600, sk: "schedule" }
];
const cache = new Map(); // url -> {t, code, type, body}
const hits = new Map();  // ip -> [count, windowStart]
function cors(res, origin) {
  if (OK_ORIGIN.test(origin || "null")) res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Access-Control-Allow-Headers", "X-Popi");
  res.setHeader("Vary", "Origin");
}
function send(res, code, type, body, extra) {
  res.writeHead(code, Object.assign({ "Content-Type": type, "Cache-Control": "no-store" }, extra || {}));
  res.end(body);
}
function upstream(path, img, fd5path, afpath) {
  return new Promise((ok, ko) => {
    const h = { "User-Agent": "POPITIPSTER-proxy/1.0", Accept: img ? "image/*" : "application/json" };
    let host = HOST;
    if (afpath) { host = AF_HOST; path = afpath; h["x-apisports-key"] = AF; }
    else if (fd5path) { host = FD5_HOST; path = fd5path; h.Authorization = "Bearer " + FD5; }
    else if (!img) h.Authorization = "Token " + KEY;
    const lib = UP_HTTP && host === HOST ? http : https;
    const rq = lib.request({ host, port: host === HOST ? UP_PORT || undefined : undefined, path, method: "GET", headers: h, timeout: 12000 }, (r) => {
      const ch = []; r.on("data", (c) => ch.push(c));
      r.on("end", () => ok({ code: r.statusCode, type: r.headers["content-type"] || "application/json", body: Buffer.concat(ch), retry: +r.headers["retry-after"] || 0 }));
    });
    rq.on("timeout", () => rq.destroy(new Error("timeout")));
    rq.on("error", ko); rq.end();
  });
}

// ---- v39b: cola global, deduplicacion y cache compartida ----
const inflight = new Map(); // clave -> Promise (misma consulta a la vez = una sola a la fuente)
let active = 0, pausedUntil = 0; const waitq = [];
const stat = { up: 0, hit: 0, dedup: 0, r429: 0, stale: 0 };
function slot() { return new Promise((ok) => { waitq.push(ok); pump(); }); }
let pumpTimer = null;
function pump() {
  if (Date.now() < pausedUntil) { if (!pumpTimer) pumpTimer = setTimeout(() => { pumpTimer = null; pump(); }, pausedUntil - Date.now() + 20); return; }
  while (active < MAXC && waitq.length) { active++; waitq.shift()(); }
}
function release() { active--; pump(); }
function setCache(url, entry) {
  if (cache.size >= CACHE_MAX) { const k = cache.keys().next().value; cache.delete(k); }
  cache.delete(url); cache.set(url, entry);
}
// consulta a la fuente: pasa por la cola global; si la fuente da 429 se pausa TODO el trafico a la fuente y se reintenta (3 veces)
async function bsd(path, img, fd5path, afpath) {
  await slot();
  try {
    for (let n = 0; ; n++) {
      stat.up++;
      const u = await upstream(path, img, fd5path, afpath);
      if (u.code !== 429 || n >= 3) return u;
      stat.r429++;
      const w = Math.min(u.retry ? u.retry * 1000 : 1500 * (n + 1), 8000);
      pausedUntil = Math.max(pausedUntil, Date.now() + w);
      await new Promise((r) => setTimeout(r, w));
    }
  } finally { release(); }
}
function fetchShared(key, fn) {
  if (inflight.has(key)) { stat.dedup++; return inflight.get(key); }
  const p = fn().finally(() => inflight.delete(key));
  inflight.set(key, p); return p;
}
// TTL real de una respuesta: las estadisticas de un partido que ya tienen datos no cambian (24 h); sin datos se miran de nuevo en 10 min
const finished = new Set(); // ids de partidos vistos en listas status=finished (solo esos pueden cachearse 24 h)
function noteFinished(url, u) {
  if (u.code !== 200 || url.indexOf("status=finished") < 0) return;
  try { (JSON.parse(u.body).results || []).forEach((e) => { if (e && e.id && e.status === "finished" || (e && e.id && e.home_score != null && e.period === "FT")) finished.add(e.id); }); if (finished.size > 20000) finished.clear(); } catch (e) {}
}
function ttlFor(route, url, u) {
  const m = url.match(/\/events\/(\d+)\/stats\/$/);
  if (m) {
    // partido ya finalizado y con datos: no cambia (24 h). Directo o programado: como antes (5 min). Finalizado sin datos: 10 min.
    if (!finished.has(+m[1])) return route.ttl;
    try { const j = JSON.parse(u.body); const s = j.stats && j.stats.home; return s && s.total_shots != null ? 86400 : 600; } catch (e) { return 600; }
  }
  return route.ttl;
}
async function getCached(url, route) {
  const now = Date.now(), c = cache.get(url);
  if (c && now - c.t < c.ttl * 1000) { stat.hit++; return { u: c, cache: "HIT" }; }
  try {
    const u = await fetchShared(url, () => bsd(url, route.img, null, null));
    if (u.code === 200) {
      noteFinished(url, u);
      if (!route.img) { try { const j = JSON.parse(u.body); j._popi = { fetched_at: new Date().toISOString(), cache_ttl_seconds: route.ttl }; u.body = Buffer.from(JSON.stringify(j)); } catch (e) {} }
      setCache(url, { t: Date.now(), ttl: ttlFor(route, url, u), code: 200, type: u.type, body: u.body });
      return { u, cache: "MISS" };
    }
    if (c) { stat.stale++; return { u: c, cache: "STALE" }; }
    return { u, cache: "MISS" };
  } catch (err) {
    if (c) { stat.stale++; return { u: c, cache: "STALE" }; }
    throw err;
  }
}
// forma de un equipo ya calculada en el servidor: lista de partidos + estadisticas de los 14 mas recientes (misma muestra que antes)
async function teamForm(tid, TF) {
  const lr = { re: null, ttl: 600 }, sr = { re: null, ttl: 600 };
  const L = await getCached("/api/v2/events/?team_id=" + tid + "&status=finished&limit=20", lr);
  if (L.u.code !== 200) return { err: L.u.code };
  let ev = []; try { ev = JSON.parse(L.u.body).results || []; } catch (e) { return { err: 502 }; }
  ev.sort((a, b) => (a.event_date < b.event_date ? 1 : -1));
  const events = ev.map((e) => ({ id: e.id, event_date: e.event_date, home_team_id: e.home_team_id, away_team_id: e.away_team_id, home_team: e.home_team, away_team: e.away_team, home_score: e.home_score, away_score: e.away_score }));
  const stats = {}; let failed = 0;
  for (const e of events.slice(0, 14)) {
    try {
      const S = await getCached("/api/v2/events/" + e.id + "/stats/", sr);
      if (S.u.code !== 200) { failed++; continue; }
      const s = JSON.parse(S.u.body).stats, g = (x) => (x ? { sh: x.total_shots, sot: x.shots_on_target, yc: x.yellow_cards, rc: x.red_cards, co: x.corner_kicks } : null);
      const r = { h: g(s.home), a: g(s.away) };
      stats[e.id] = !r.h || r.h.sh == null ? null : r; // null = la fuente no tiene estadisticas de ese partido
    } catch (x) { failed++; }
  }
  return { tid: +tid, events, stats, failed, _popi: { fetched_at: new Date().toISOString(), sample: Math.min(14, events.length) } };
}

// ---- v45: GOAL API (Jamaica, Aruba, Copa de Uruguay, Paulista sub-20). La clave vive en GOAL_KEY, nunca llega a la app. Aditivo: no toca nada anterior.
const GOAL_HOST = "api.goal-api.com";
const GOAL_LEAGUES = [
  { k: "jam", id: "cmr77dxek00v3rx06sid7w3j7", name: "Jamaica Premier League", official: true },
  { k: "aru", id: "cmr77dx6p00rgrx06q15zhiln", name: "Aruba Division di Honor" },
  { k: "uru", id: "cmr77dwyu00otrx0642eyfq32", name: "Copa de Uruguay" },
  { k: "pau", id: "cmr77dvwz00durx06lfosi8mf", name: "Paulista sub-20" }
];
const goallog = []; // tope de seguridad: llamadas a GOAL por hora
function goalGet(path) {
  return new Promise((ok, ko) => {
    const now = Date.now();
    while (goallog.length && now - goallog[0] > 3600000) goallog.shift();
    if (goallog.length >= 120) return ko(new Error("tope por hora"));
    goallog.push(now);
    const rq = https.request({ host: GOAL_HOST, path: "/v1" + path, method: "GET", headers: { Authorization: "Bearer " + GOAL, Accept: "application/json", "User-Agent": "POPITIPSTER-proxy/1.0" }, timeout: 15000 }, (r) => {
      const ch = []; r.on("data", (c) => ch.push(c));
      r.on("end", () => { try { ok(JSON.parse(Buffer.concat(ch).toString())); } catch (e) { ko(new Error("json " + r.statusCode)); } });
    });
    rq.on("timeout", () => rq.destroy(new Error("timeout"))); rq.on("error", ko); rq.end();
  });
}
async function goalPages(path) {
  let out = [], off = 0;
  for (let n = 0; n < 8; n++) {
    const d = await goalGet(path + (path.indexOf("?") < 0 ? "?" : "&") + "limit=100&offset=" + off);
    if (!d.success) throw new Error("goal " + (d.code || ""));
    out = out.concat(d.data || []);
    if (!d.pagination || !d.pagination.hasMore) break;
    off += 100;
  }
  return out;
}
async function goalLeague(L) {
  const [sched, fin] = await Promise.all([goalPages("/leagues/" + L.id + "/fixtures?status=SCHEDULED"), goalPages("/leagues/" + L.id + "/fixtures?status=FINISHED")]);
  const now = Date.now();
  fin.sort((a, b) => (a.kickoffUtc < b.kickoffUtc ? 1 : -1)); // mas reciente primero
  const season = fin.length ? fin[0].leagueYear : null;
  const num = (x) => (x == null || x === "" ? null : +x);
  const form = {}, st = {};
  fin.forEach((f) => {
    const hs = num(f.homeTeamScore), as = num(f.awayTeamScore); if (hs == null || as == null) return;
    [[f.homeTeamId, hs, as], [f.awayTeamId, as, hs]].forEach((z) => {
      const r = hs === as ? "D" : z[1] > z[2] ? "W" : "L";
      if (!form[z[0]]) form[z[0]] = ""; if (form[z[0]].length < 5) form[z[0]] += r;
      if (f.leagueYear === season) {
        const t = st[z[0]] || (st[z[0]] = { gamesPlayed: 0, pointsFor: 0, pointsAgainst: 0, wins: 0, ties: 0, losses: 0 });
        t.gamesPlayed++; t.pointsFor += z[1]; t.pointsAgainst += z[2]; if (r === "W") t.wins++; else if (r === "D") t.ties++; else t.losses++;
      }
    });
  });
  let table = null;
  if (L.official) {
    try { const d = await goalGet("/leagues/" + L.id + "/standings"); if (d.success && d.data && d.data.length) { table = {}; d.data.forEach((r) => { table[r.teamId] = +r.overallLeaguePosition; }); } } catch (e) {}
  }
  if (table) Object.keys(st).forEach((id) => { if (table[id]) st[id].rank = table[id]; });
  const ev = (f) => ({ id: f.id, t: f.kickoffUtc, s: f.matchStatus, hs: num(f.homeTeamScore), as: num(f.awayTeamScore), rd: f.matchRound, stg: f.stageName,
    h: { id: f.homeTeamId, n: f.homeTeamName, b: f.teamHomeBadge }, a: { id: f.awayTeamId, n: f.awayTeamName, b: f.teamAwayBadge } });
  const keep = sched.filter((f) => { const t = Date.parse(f.kickoffUtc); return t > now - 36e5 * 6 && t < now + 15 * 864e5; }).map(ev);
  const rec = fin.filter((f) => Date.parse(f.kickoffUtc) > now - 7 * 864e5).map(ev);
  return { k: L.k, name: L.name, season, events: keep.concat(rec), form, stats: st, official_table: !!table };
}
async function goalAll() {
  const out = [];
  for (const L of GOAL_LEAGUES) { try { out.push(await goalLeague(L)); } catch (e) { out.push({ k: L.k, name: L.name, err: String(e.message || e), events: [] }); } }
  return { leagues: out, _popi: { fetched_at: new Date().toISOString(), source: "GOAL API" } };
}
let goalCache = null;
http.createServer(async (req, res) => {
  const origin = req.headers.origin;
  cors(res, origin);
  // v59: POST /chat -> Cloudflare Workers AI (modelo fijo, token solo en el servidor)
  if (req.url === "/chat" || req.url === "/chat?") {
    const hd = { "Access-Control-Allow-Headers": "X-Popi, Content-Type", "Access-Control-Allow-Methods": "POST, OPTIONS" };
    if (req.method === "OPTIONS") { for (const k in hd) res.setHeader(k, hd[k]); return send(res, 204, "text/plain", ""); }
    if (req.method !== "POST") return send(res, 405, "text/plain", "no");
    for (const k in hd) res.setHeader(k, hd[k]);
    if (!CF_TOKEN) return send(res, 503, "text/plain", "chat no configurado");
    if (!APP || req.headers["x-popi"] !== APP) return send(res, 403, "text/plain", "no");
    if (req.headers.origin && !OK_ORIGIN.test(req.headers.origin)) return send(res, 403, "text/plain", "no");
    const cip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim(), cn = Date.now();
    const ce = chatHits.get(cip) || [0, cn, 0, cn];
    if (cn - ce[1] > 60000) { ce[0] = 0; ce[1] = cn; }
    if (cn - ce[3] > 86400000) { ce[2] = 0; ce[3] = cn; }
    if (++ce[0] > CHAT_PER_MIN || ++ce[2] > CHAT_PER_DAY) { chatHits.set(cip, ce); return send(res, 429, "text/plain", "demasiadas peticiones de chat"); }
    chatHits.set(cip, ce); if (chatHits.size > 5000) chatHits.clear();
    if (chatDay.n >= CHAT_GLOBAL_DAY && Date.now() - chatDay.t < 86400000) return send(res, 429, "text/plain", "limite diario de chat");
    if (Date.now() - chatDay.t >= 86400000) { chatDay.n = 0; chatDay.t = Date.now(); }
    let raw = "", big = false;
    req.on("data", (c) => { raw += c; if (raw.length > 60000) { big = true; req.destroy(); } });
    req.on("end", () => {
      if (big) return;
      let b; try { b = JSON.parse(raw); } catch (e) { return send(res, 400, "text/plain", "json"); }
      if (!b || !Array.isArray(b.messages) || !b.messages.length || b.messages.length > 40) return send(res, 400, "text/plain", "messages");
      const msgs = b.messages.map((m) => ({ role: ["system", "user", "assistant"].includes(m && m.role) ? m.role : "user", content: String((m && m.content) || "").slice(0, 8000) }));
      const stream = b.stream === true;
      const mt = Math.max(1, Math.min(CHAT_MAXTOK, +b.max_tokens || CHAT_MAXTOK));
      const payload = Buffer.from(JSON.stringify({ model: CHAT_MODEL, messages: msgs, max_tokens: mt, stream }));
      chatDay.n++;
      const up = https.request({ host: "api.cloudflare.com", path: "/client/v4/accounts/" + CF_ACCT + "/ai/v1/chat/completions", method: "POST", headers: { "content-type": "application/json", authorization: "Bearer " + CF_TOKEN, "content-length": payload.length }, timeout: 60000 }, (r) => {
        res.writeHead(r.statusCode === 200 ? 200 : 502, Object.assign({ "Content-Type": stream ? "text/event-stream; charset=utf-8" : "application/json; charset=utf-8", "Cache-Control": "no-cache", "X-Accel-Buffering": "no" }, res.getHeaders()));
        r.pipe(res);
      });
      up.on("timeout", () => up.destroy(new Error("timeout")));
      up.on("error", () => { if (!res.headersSent) send(res, 502, "text/plain", "chat upstream"); else res.end(); });
      up.write(payload); up.end();
    });
    return;
  }
  if (req.method === "OPTIONS") return send(res, 204, "text/plain", "");
  if (req.url === "/health") return send(res, 200, "text/plain", "ok");
  if (req.url === "/stats-proxy" && APP && req.headers["x-popi"] === APP) return send(res, 200, "application/json", JSON.stringify(Object.assign({ cache: cache.size, active, queued: waitq.length }, stat)));
  if (req.method !== "GET") return send(res, 405, "text/plain", "no");
  const ip = (req.headers["x-forwarded-for"] || req.socket.remoteAddress || "").split(",")[0].trim();
  const now = Date.now(), e = hits.get(ip) || [0, now];
  if (now - e[1] > 60000) { e[0] = 0; e[1] = now; }
  if (++e[0] > IP_LIMIT) { hits.set(ip, e); return send(res, 429, "text/plain", "demasiadas peticiones"); }
  hits.set(ip, e); if (hits.size > 5000) hits.clear();
  if (req.url === "/v45/goal/all") {
    if (!GOAL) return send(res, 503, "text/plain", "goal no configurado");
    if (!APP || req.headers["x-popi"] !== APP) return send(res, 403, "text/plain", "no");
    if (req.headers.origin && !OK_ORIGIN.test(req.headers.origin)) return send(res, 403, "text/plain", "no");
    if (goalCache && Date.now() - goalCache.t < 1800 * 1000) return send(res, 200, "application/json", goalCache.body, { "X-Cache": "HIT" });
    try {
      const r = await fetchShared("goal-all", goalAll);
      const body = Buffer.from(JSON.stringify(r));
      const bad = r.leagues.some((l) => l.err);
      goalCache = { t: bad ? Date.now() - 1740 * 1000 : Date.now(), body };
      return send(res, 200, "application/json", body, { "X-Cache": "MISS" });
    } catch (err) {
      if (goalCache) return send(res, 200, "application/json", goalCache.body, { "X-Cache": "STALE" });
      return send(res, 502, "text/plain", "upstream: " + err.message);
    }
  }
  // v60: CSV de football-data.co.uk (gratis, sin CORS). Solo ligas fijas, solo lectura, cache 6 h. Aditivo.
  const fdm = req.url.match(/^\/v60\/fd\/(E0|E1|E2|E3|EC|SC0|SC1|D1|D2|I1|I2|SP1|SP2|F1|F2|N1|B1|P1|T1|G1)$/);
  if (fdm) {
    if (!APP || req.headers["x-popi"] !== APP) return send(res, 403, "text/plain", "no");
    if (req.headers.origin && !OK_ORIGIN.test(req.headers.origin)) return send(res, 403, "text/plain", "no");
    const key = req.url, c0 = cache.get(key);
    if (c0 && Date.now() - c0.t < 21600 * 1000) { stat.hit++; return send(res, 200, "text/csv; charset=utf-8", c0.body, { "X-Cache": "HIT" }); }
    const nd = new Date(), yy = nd.getUTCFullYear() % 100, ss = (nd.getUTCMonth() >= 6 ? yy : yy - 1), season = ("0" + ss).slice(-2) + ("0" + (ss + 1)).slice(-2);
    const getCsv = (se) => fetchShared("fd" + se + fdm[1], () => new Promise((ok, ko) => {
      const rq = https.request({ host: "football-data.co.uk", path: "/mmz4281/" + se + "/" + fdm[1] + ".csv", method: "GET", headers: { "User-Agent": "POPITIPSTER-proxy/1.0" }, timeout: 15000 }, (r) => {
        const ch = []; r.on("data", (d) => ch.push(d)); r.on("end", () => ok({ code: r.statusCode, body: Buffer.concat(ch) }));
      });
      rq.on("timeout", () => rq.destroy(new Error("timeout"))); rq.on("error", ko); rq.end();
    }));
    try {
      let r = await getCsv(season);
      if (r.code !== 200 || r.body.length < 200) { const prev = ("0" + ((ss + 99) % 100)).slice(-2) + ("0" + ss).slice(-2); if (r.code === 404) r = await getCsv(prev); }
      if (r.code !== 200 || r.body.length < 200) { if (c0) return send(res, 200, "text/csv; charset=utf-8", c0.body, { "X-Cache": "STALE" }); return send(res, 502, "text/plain", "fuente: " + r.code); }
      setCache(key, { t: Date.now(), ttl: 21600, code: 200, type: "text/csv", body: r.body });
      return send(res, 200, "text/csv; charset=utf-8", r.body, { "X-Cache": "MISS" });
    } catch (err) {
      if (c0) return send(res, 200, "text/csv; charset=utf-8", c0.body, { "X-Cache": "STALE" });
      return send(res, 502, "text/plain", "upstream: " + err.message);
    }
  }
  const route = ROUTES.find((r) => r.re.test(req.url));
  if (!route) return send(res, 404, "text/plain", "no");
  if (!route.img && (!APP || req.headers["x-popi"] !== APP)) return send(res, 403, "text/plain", "no");
  if (!route.img && req.headers.origin && !OK_ORIGIN.test(req.headers.origin)) return send(res, 403, "text/plain", "no");
  if (route.teamform) {
    const tid = req.url.match(route.re)[1], key = req.url;
    const c0 = cache.get(key);
    if (c0 && Date.now() - c0.t < route.ttl * 1000) { stat.hit++; return send(res, 200, "application/json", c0.body, { "X-Cache": "HIT" }); }
    try {
      const r = await fetchShared(key, () => teamForm(tid));
      if (r.err) { if (c0) return send(res, 200, "application/json", c0.body, { "X-Cache": "STALE" }); return send(res, r.err, "text/plain", "fuente: " + r.err); }
      const body = Buffer.from(JSON.stringify(r));
      // si faltaron consultas por fallo, se guarda poco rato para volver a intentar
      setCache(key, { t: Date.now(), ttl: r.failed ? 60 : route.ttl, code: 200, type: "application/json", body });
      return send(res, 200, "application/json", body, { "X-Cache": "MISS" });
    } catch (err) {
      if (c0) return send(res, 200, "application/json", c0.body, { "X-Cache": "STALE" });
      return send(res, 502, "text/plain", "upstream: " + err.message);
    }
  }
  if (route.sk) {
    if (!STRIKER) return send(res, 503, "text/plain", "striker no configurado");
    const m = req.url.match(route.re);
    while (sklog.length && now - sklog[0] > 2592000000) sklog.shift(); // ventana 30 dias
    const cS = cache.get(req.url);
    if (cS && now - cS.t < cS.ttl * 1000) { stat.hit++; return send(res, 200, "application/json", cS.body, { "X-Cache": "HIT" }); }
    if (sklog.length >= SK_MONTHLY) {
      if (cS) { stat.stale++; return send(res, 200, "application/json", cS.body, { "X-Cache": "STALE" }); }
      return send(res, 429, "text/plain", "limite mensual striker, reintenta mas tarde");
    }
    const tool = route.sk === "game" ? "get_game" : route.sk === "lineups" ? "get_lineups" : "get_schedule";
    const payload = route.sk === "schedule" ? { league: "ligamx", days: Math.min(+m[1] || 14, 30) } : { game_id: m[1], league: "ligamx" };
    try {
      const u = await fetchShared("sk:" + req.url, () => skpost(tool, payload));
      if (u.code === 200) {
        sklog.push(now);
        let ttl = route.ttl;
        try { const j = JSON.parse(u.body); if (j.data && j.data.game && j.data.game.status === "final") ttl = 86400; j._popi = { fetched_at: new Date().toISOString(), cache_ttl_seconds: ttl }; u.body = Buffer.from(JSON.stringify(j)); } catch (e) {}
        setCache(req.url, { t: Date.now(), ttl, code: 200, type: "application/json", body: u.body });
        return send(res, 200, "application/json", u.body, { "X-Cache": "MISS" });
      }
      if (cS) { stat.stale++; return send(res, 200, "application/json", cS.body, { "X-Cache": "STALE" }); }
      return send(res, u.code || 502, "text/plain", "striker: " + u.code);
    } catch (err) {
      if (cS) { stat.stale++; return send(res, 200, "application/json", cS.body, { "X-Cache": "STALE" }); }
      return send(res, 502, "text/plain", "upstream: " + err.message);
    }
  }
  let fd5path = null, afpath = null;
  if (route.af) {
    if (!AF) return send(res, 503, "text/plain", "af no configurado");
    const m = req.url.match(route.re);
    while (aflog.length && now - aflog[0] > 86400000) aflog.shift();
    if (aflog.length >= AF_DAILY) {
      const st = cache.get(req.url);
      if (st) return send(res, st.code, st.type, st.body, { "X-Cache": "STALE" });
      return send(res, 429, "text/plain", "limite diario api-football, reintenta manana");
    }
    if (route.af === "fixtures") afpath = "/fixtures?league=" + m[1] + "&season=" + m[2] + "&date=" + m[3];
    else if (route.af === "fixture") afpath = "/fixtures?id=" + m[1];
    else if (route.af === "lineups") afpath = "/fixtures/lineups?fixture=" + m[1];
    else if (route.af === "injuries") afpath = "/injuries?fixture=" + m[1];
    else if (route.af === "injuryleague") afpath = "/injuries?league=" + m[1] + "&season=" + m[2];
    else if (route.af === "squad") afpath = "/players/squads?team=" + m[1];
    else if (route.af === "topscorers") afpath = "/players/topscorers?league=" + m[1] + "&season=" + m[2];
  }
  if (route.fd5) {
    if (!FD5) return send(res, 503, "text/plain", "fd5 no configurado");
    const m = req.url.match(route.re);
    if (route.fd5 === "fixtures") {
      if (!FD5_LEAGUES[m[1]]) return send(res, 404, "text/plain", "liga fuera del plan");
      fd5path = "/v1/leagues/" + m[1] + "/fixtures?start_time=" + m[2] + "&per_page=50&order=asc";
    } else if (route.fd5 === "odds") {
      fd5path = "/v1/fixtures/" + m[1] + "/odds";
      while (fd5log.length && now - fd5log[0] > 3600000) fd5log.shift();
      if (fd5log.length >= 45) {
        const st = cache.get(req.url);
        if (st) return send(res, st.code, st.type, st.body, { "X-Cache": "STALE" });
        return send(res, 429, "text/plain", "limite de cuotas por hora, reintenta mas tarde");
      }
    } else if (route.fd5 === "table") {
      if (!FD5_LEAGUES[m[1]]) return send(res, 404, "text/plain", "liga fuera del plan");
      fd5path = "/v1/standings?league=" + m[1] + "&type=" + m[2];
    }
  }
  if (!route.fd5 && !route.af) {
    try {
      const g = await getCached(req.url, route);
      return send(res, g.u.code, g.u.type, g.u.body, { "X-Cache": g.cache, "Cache-Control": route.img ? "public, max-age=86400" : "no-store" });
    } catch (err) { return send(res, 502, "text/plain", "upstream: " + err.message); }
  }
  const c = cache.get(req.url);
  if (c && now - c.t < route.ttl * 1000) return send(res, c.code, c.type, c.body, { "X-Cache": "HIT", "Cache-Control": route.img ? "public, max-age=86400" : "no-store" });
  try {
    const u = await upstream(req.url, route.img, fd5path, afpath);
    if (fd5path && route.fd5 === "odds") fd5log.push(now);
    if (afpath) aflog.push(now);
    if (!route.img && u.code === 200) { try { const j = JSON.parse(u.body); j._popi = { fetched_at: new Date().toISOString(), cache_ttl_seconds: route.ttl }; u.body = Buffer.from(JSON.stringify(j)); } catch(e) {} }
    if (u.code === 200) { if (cache.size > 800) cache.clear(); cache.set(req.url, { t: now, code: 200, type: u.type, body: u.body }); }
    else if (c) return send(res, c.code, c.type, c.body, { "X-Cache": "STALE" });
    return send(res, u.code, u.type, u.body, { "X-Cache": "MISS", "Cache-Control": route.img ? "public, max-age=86400" : "no-store" });
  } catch (err) {
    if (c) return send(res, c.code, c.type, c.body, { "X-Cache": "STALE" });
    return send(res, 502, "text/plain", "upstream: " + err.message);
  }
}).listen(process.env.PORT || 3000);
