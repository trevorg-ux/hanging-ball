/* Netlify adapter for the Hanging Ball page.
   Inside Claude the page saves through Claude's own "db". On Netlify that doesn't exist, so this file gives the page
   the same db calls it already uses (doc, collection, onSnapshot, update, set, add, get), backed by /api on this site.
   Loaded before the page's own script; the page itself is unchanged. */
(function () {
  "use strict";
  if (window.claude && typeof window.claude.use === "function") return;   // running inside Claude: leave it alone
  var API = "/api", POLL = 4000;

  // the two photos are optional: hide them cleanly if they weren't uploaded
  document.addEventListener("error", function (e) { var t = e.target; if (t && t.tagName === "IMG") t.style.display = "none"; }, true);

  var state = null, lastSig = "", subs = [], failed = false, timer = null, inflight = false;
  var recentP = {}, recentC = [], recentB = [];   // this phone's saves, kept on screen until the server has caught up

  function isObj(v) { return v && typeof v === "object" && !Array.isArray(v); }
  function merge(a, b) { var o = Object.assign({}, a); Object.keys(b).forEach(function (k) { o[k] = isObj(b[k]) && isObj(o[k]) ? merge(o[k], b[k]) : b[k]; }); return o; }

  function view() {
    if (!state) return null;
    var t = Date.now(), players = {};
    Object.keys(state.players || {}).forEach(function (id) { players[id] = Object.assign({}, state.players[id]); });
    Object.keys(recentP).forEach(function (id) {
      Object.keys(recentP[id]).forEach(function (f) {
        var r = recentP[id][f];
        if (r.until < t) { delete recentP[id][f]; return; }
        players[id] = players[id] || {};
        if (r.v === null) delete players[id][f]; else players[id][f] = r.v;
      });
    });
    var config = state.config;
    recentC = recentC.filter(function (r) { return r.until >= t; });
    recentC.forEach(function (r) { config = r.set ? r.data : merge(config || {}, r.data); });
    var banter = (state.banter || []).slice();
    recentB = recentB.filter(function (r) { return r.until >= t; });
    recentB.forEach(function (r) { if (!banter.some(function (m) { return m.ts === r.m.ts && m.name === r.m.name; })) banter.push(r.m); });
    banter.sort(function (a, b) { return b.ts - a.ts; });
    return { players: players, config: config, banter: banter };
  }
  function snapFor(kind, v, limit) {
    if (kind === "players") return { docs: Object.keys(v.players).map(function (id) { var d = v.players[id]; return { id: id, data: function () { return Object.assign({}, d); } }; }), metadata: { fromCache: false } };
    if (kind === "config") return { exists: !!v.config, data: function () { return Object.assign({}, v.config || {}); }, metadata: { fromCache: false } };
    return { docs: v.banter.slice(0, limit || 150).map(function (m) { return { id: String(m.ts), data: function () { return Object.assign({}, m); } }; }), metadata: { fromCache: false } };
  }
  function emit(force) {
    var v = view(); if (!v) return;
    var sig = JSON.stringify(v); if (!force && sig === lastSig) return; lastSig = sig;
    subs.slice().forEach(function (s) { try { s.next(snapFor(s.kind, v, s.limit)); } catch (e) {} });
  }
  function fail(e) {
    if (failed) return; failed = true;
    subs.slice().forEach(function (s) { if (s.err) try { s.err(e); } catch (x) {} });
  }
  function load() {
    return fetch(API + "/state", { cache: "no-store" })
      .then(function (r) { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
      .then(function (j) { state = j; var was = failed; failed = false; emit(was); return j; });
  }
  function poll() { if (inflight) return; inflight = true; load().catch(fail).then(function () { inflight = false; }); }
  function start() {
    if (timer) return;
    poll();
    timer = setInterval(function () { if (!document.hidden) poll(); }, POLL);
    document.addEventListener("visibilitychange", function () { if (!document.hidden) poll(); });
    window.addEventListener("online", poll);
  }
  function send(body) {
    return fetch(API + "/write", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok) { var e = new Error(j.error || ("HTTP " + r.status)); e.code = r.status === 400 ? "failed_precondition" : "unavailable"; throw e; }
          return j;
        });
      });
  }
  function remember(path, data, set) {
    var until = Date.now() + 15000, parts = path.split("/");
    if (parts[0] === "players") {
      var id = parts[1]; recentP[id] = recentP[id] || {};
      Object.keys(data).forEach(function (f) { recentP[id][f] = { v: data[f], until: until }; });
    } else recentC.push({ data: data, set: set, until: until });
  }
  function after() { emit(); setTimeout(poll, 700); }
  function subscribe(kind, limit, next, err) {
    var s = { kind: kind, limit: limit, next: next, err: err }; subs.push(s); start();
    if (state) setTimeout(function () { next(snapFor(kind, view(), limit)); }, 0);
    return function () { var i = subs.indexOf(s); if (i >= 0) subs.splice(i, 1); };
  }
  function docRef(path) {
    var kind = path === "config/main" ? "config" : "players";
    return {
      update: function (f) { return send({ path: path, op: "update", data: f }).then(function () { remember(path, f, false); after(); }); },
      set: function (f) { return send({ path: path, op: "set", data: f }).then(function () { remember(path, f, true); after(); }); },
      get: function () { return load().then(function () { return snapFor(kind, view()); }); },
      onSnapshot: function (next, err) { return subscribe(kind, 0, next, err); }
    };
  }
  function collRef(name, limit) {
    return {
      orderBy: function () { return collRef(name, limit); },
      limit: function (n) { return collRef(name, n); },
      doc: function (id) { return docRef(name + "/" + id); },
      get: function () { return load().then(function () { return snapFor(name, view(), limit); }); },
      onSnapshot: function (next, err) { return subscribe(name, limit, next, err); },
      add: function (m) {
        return send({ path: name, op: "add", data: m }).then(function (j) {
          recentB.push({ m: j.message || m, until: Date.now() + 15000 }); after();
          return { id: String((j.message || m).ts) };
        });
      }
    };
  }
  var db = { doc: docRef, collection: function (n) { return collRef(n, 0); } };
  window.claude = { use: function (name) { return Promise.resolve(name === "db" ? db : null); } };
})();
