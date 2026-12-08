"use strict";
/* บันทึกหน้าจอ, the locked copy: the login page. publish.js writes the page with window.LOCKED = {kid, ub, db, app}
   and the app itself sealed in app.enc ({body, js}: screen-recorder.html's markup and script).
   A name + e-mail opens one box in users.json; the box holds the content key; the key opens app.enc; the app then
   replaces this page. One name, one device at a time, through the same Firebase database as BookShelf.
   Taken from BookShelf (D:\xProjects\BookShelf\site\app.js, the PURE block and the session watch). */

// ---- PURE-BEGIN: no DOM in here (node can run this block)
function b64d(s) {
  const b = atob(s), u = new Uint8Array(b.length);
  for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i);
  return u;
}
function normId(s) { return String(s || "").trim().toLowerCase(); }
async function openBox(key, bytes) {
  return new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12) }, key, bytes.subarray(12)));
}
async function userKey(name, email, salt, iter) {
  const raw = new TextEncoder().encode(normId(name) + "\n" + normId(email));
  const base = await crypto.subtle.importKey("raw", raw, "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", salt, iterations: iter, hash: "SHA-256" }, base,
                                 { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
}
// what this name and e-mail open in users.json: {k, until}, or null. The boxes carry no name: each is tried.
async function unlock(users, name, email) {
  const key = await userKey(name, email, b64d(users.salt), users.iter);
  for (const box of users.entries || []) {
    try { return JSON.parse(new TextDecoder().decode(await openBox(key, b64d(box)))); } catch (e) { /* not this one */ }
  }
  return null;
}
function contentKey(k) { return crypto.subtle.importKey("raw", b64d(k), "AES-GCM", false, ["decrypt"]); }
function dayOf(d) {
  return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
}
function expired(until, today) { return !!until && until < today; }  // the last day is still a day they can use
function thaiDate(ymd) {
  const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(ymd || "");
  if (!m) return "";
  return +m[3] + " " + ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."][+m[2] - 1] + " " + (+m[1] + 543);
}
// where this user's record is in the sessions database. "sr-session|" keeps it apart from BookShelf's ("bs-session|"):
// the same person may read on one device and record on another.
async function sessionId(k, name, email) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode("sr-session|" + k + "|" + normId(name) + "|" + normId(email)));
  return Array.from(new Uint8Array(h), b => b.toString(16).padStart(2, "0")).join("");
}
const SESSION_STALE = 150000;  // a device not heard from for this long (ms) no longer holds the name
const SESSION_BEAT = 30000;    // how often a device says it is still there
function sessionVerdict(rec, device, now) {
  if (!rec || typeof rec.d !== "string" || !rec.t) return "free";
  if (rec.d === device) return "mine";
  return now - rec.t > SESSION_STALE ? "free" : "busy";
}
// another device took this one's place (however long ago): this one is out; coming back is a new login
function sessionLost(rec, device) {
  return !!rec && typeof rec.d === "string" && rec.d !== device;
}
// ---- PURE-END
if (typeof module !== "undefined") module.exports = { b64d, normId, openBox, userKey, unlock, contentKey, dayOf, expired,
  thaiDate, sessionId, sessionVerdict, sessionLost, SESSION_STALE, SESSION_BEAT };

(function () {
  if (typeof document === "undefined") return;
  const LOCKED = window.LOCKED;
  if (!LOCKED) return;
  const $ = s => document.querySelector(s);
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const store = {
    get(k, d) { try { const v = localStorage.getItem("sr." + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem("sr." + k, JSON.stringify(v)); } catch (e) { /* private window */ } },
  };
  let KEY = null, AUTH = null, MOUNTED = false, PENDING = null;

  const ICON_MOON = '<svg viewBox="0 0 24 24"><path d="M12.3 3a9 9 0 1 0 8.7 11.3A7 7 0 0 1 12.3 3z"/></svg>';
  const ICON_SUN = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4.5"/><path d="M11 1h2v4h-2zM11 19h2v4h-2zM1 11h4v2H1zM19 11h4v2h-4zM4.2 5.6l1.4-1.4 2.8 2.8-1.4 1.4zM15.6 17l1.4-1.4 2.8 2.8-1.4 1.4zM4.2 18.4 7 15.6 8.4 17l-2.8 2.8zM15.6 7 18.4 4.2l1.4 1.4L17 8.4z"/></svg>';
  const EMBLEM = '<div class="emblem"><svg viewBox="0 0 24 24"><path d="M3 4h18a1 1 0 0 1 1 1v11a1 1 0 0 1-1 1h-7v2h3v2H7v-2h3v-2H3a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1zm1 2v9h16V6H4zm8 1.5a3 3 0 1 1 0 6 3 3 0 0 1 0-6z"/></svg></div>';
  const night = () => document.documentElement.dataset.theme === "night";
  const themeBtn = () => `<button class="ib" id="gTheme" type="button" aria-label="สลับโหมดกลางวัน / กลางคืน">${night() ? ICON_SUN : ICON_MOON}</button>`;
  function wireTheme() {
    const b = $("#gTheme");
    if (b) b.onclick = () => {
      const n = night();
      if (n) document.documentElement.removeAttribute("data-theme"); else document.documentElement.dataset.theme = "night";
      try { localStorage.setItem("screenRecorder.theme", n ? "paper" : "night"); } catch (e) {}
      b.innerHTML = night() ? ICON_SUN : ICON_MOON;
    };
  }
  function page(html) {
    document.body.innerHTML = `<div class="gate">${html}${themeBtn()}<p class="foot">ใช้ได้ทีละเครื่อง · ใช้บน Chrome / Edge บนคอมพิวเตอร์</p></div>`;
    wireTheme();
  }

  async function fetchBox(url) {
    const r = await fetch(url, { cache: "no-store" });
    if (!r.ok) throw new Error("HTTP " + r.status);
    return openBox(KEY, new Uint8Array(await r.arrayBuffer()));
  }
  const fetchUsers = () => fetch("users.json?t=" + Date.now(), { cache: "no-store" }).then(r => r.json());

  // ---- one name, one device at a time (only when publish.js was given a sessions database: LOCKED.db)
  const SES = { id: "", timer: 0, dev: "", es: null, skew: 0 };
  function deviceId() {
    if (SES.dev) return SES.dev;
    let d = store.get("dev");
    if (!/^[0-9a-f]{32}$/.test(d || "")) {
      d = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, "0")).join("");
      store.set("dev", d);
    }
    return (SES.dev = d);
  }
  const sesUrl = () => LOCKED.db + "/s/" + SES.id + ".json";
  const sesGet = () => fetch(sesUrl(), { cache: "no-store" }).then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); });
  const sesPut = (release, keep) => fetch(sesUrl(), { method: "PUT", keepalive: !!keep,
    body: JSON.stringify({ d: deviceId(), t: release ? 0 : { ".sv": "timestamp" } }) })
    .then(r => { if (!r.ok) throw new Error("HTTP " + r.status); return r.json(); })
    .then(j => { if (j && j.t) SES.skew = j.t - Date.now(); });
  // "busy" when another device holds the name now; else the name is taken for this device.
  // The database out of reach: they come in all the same (as BookShelf: a service down must not lock friends out).
  async function claim(a, force) {
    if (!LOCKED.db) return "ok";
    try {
      SES.id = await sessionId(a.k, a.name, a.email);
      if (!force && sessionVerdict(await sesGet(), deviceId(), Date.now() + SES.skew) === "busy") return "busy";
      await sesPut();
    } catch (e) { /* out of reach: no lock this time; the next beat tries again */ }
    watch();
    return "ok";
  }
  function watch() {
    unwatch();
    SES.timer = setInterval(beat, SESSION_BEAT);
    if (window.EventSource) {
      try {
        SES.es = new EventSource(sesUrl());
        SES.es.addEventListener("put", check);
        SES.es.addEventListener("patch", check);
      } catch (e) { SES.es = null; }
    }
  }
  function unwatch() {
    clearInterval(SES.timer);
    if (SES.es) { SES.es.close(); SES.es = null; }
  }
  async function check() {
    if (!KEY || !SES.id || !LOCKED.db) return;
    try { if (sessionLost(await sesGet(), deviceId())) kicked(); } catch (e) { /* out of reach: keep recording */ }
  }
  async function beat() {
    if (!KEY || !SES.id || !LOCKED.db) return;
    try {
      if (sessionLost(await sesGet(), deviceId())) return kicked();
      await sesPut();
    } catch (e) { /* out of reach */ }
  }
  function leave(keep) {
    unwatch();
    if (LOCKED.db && SES.id && KEY) sesPut(true, keep).catch(() => {});
  }
  // Another device came in with this name. The app is told first: it stops a recording and keeps the file to save.
  function kicked() {
    if (!KEY) return;
    unwatch();
    const a = AUTH || {};
    KEY = AUTH = null;
    forget(a);  // the key is not kept: coming back is a new login
    if (MOUNTED && typeof window.recorderLockOut === "function") window.recorderLockOut(WHY.kicked);
    else showLogin("kicked");
  }

  async function enter(a, users, force) {
    try {
      if (!a || !a.name || !a.email) return "";
      if (!a.k || a.kid !== LOCKED.kid || a.ub !== LOCKED.ub) {  // the list or the key changed: still on it?
        const box = await unlock(users || await fetchUsers(), a.name, a.email);
        if (!box) { forget(a); return "revoked"; }
        a = { name: normId(a.name), email: normId(a.email), k: box.k, until: box.until, kid: LOCKED.kid, ub: LOCKED.ub };
      }
      if (expired(a.until, dayOf(new Date()))) {
        AUTH = a;
        forget(a);
        return "expired";
      }
      if ((await claim(a, force)) === "busy") { PENDING = a; return "busy"; }
      PENDING = null;
      KEY = await contentKey(a.k);
      const app = JSON.parse(new TextDecoder().decode(await fetchBox(LOCKED.app)));
      AUTH = a;
      store.set("auth", a);
      mount(app);
      return "ok";
    } catch (e) { return "error"; }
  }
  // the app replaces this page: its markup, then its script run as a page script
  function mount(app) {
    window.RECORDER_GATE = { name: AUTH.name, until: AUTH.until, logout };
    document.title = "บันทึกหน้าจอ";
    document.body.innerHTML = app.body;
    const s = document.createElement("script");
    s.textContent = app.js;
    document.body.appendChild(s);
    MOUNTED = true;
  }
  // this device no longer opens the app by itself; the name and e-mail stay only to fill in the form
  function forget(a) {
    store.set("auth", null);
    if (a && a.name) store.set("last", { name: a.name, email: a.email });
  }
  function logout() {
    leave();
    forget(AUTH);
    KEY = AUTH = null;
    location.reload();
  }

  const after = res => (res === "ok" ? null : res === "busy" ? showBusy() : showLogin(res));
  const WHY = { revoked: "ชื่อผู้ใช้นี้ใช้ไม่ได้แล้ว ติดต่อผู้ดูแล", error: "เปิดแอปไม่ได้ ตรวจอินเทอร์เน็ตแล้วลองอีกครั้ง",
                wrong: "ชื่อผู้ใช้หรืออีเมลไม่ถูก", kicked: "มีการเข้าใช้ชื่อนี้จากอีกเครื่อง เครื่องนี้จึงออกจากระบบ" };
  function showBusy() {
    page(`<div class="gatecard">${EMBLEM}
      <h1>ชื่อนี้กำลังใช้อยู่ที่อีกเครื่อง</h1>
      <p>หนึ่งชื่อผู้ใช้ใช้ได้ทีละเครื่อง ถ้าเข้าต่อ เครื่องนั้นจะหยุดอัดและออกจากระบบ</p>
      <button class="big" id="gTake" type="button">เข้าต่อที่เครื่องนี้</button>
      <button class="pill" id="gCancel" type="button">ยกเลิก</button></div>`);
    $("#gTake").onclick = e => { e.target.disabled = true; (PENDING ? enter(PENDING, null, true).then(after) : showLogin("")); };
    $("#gCancel").onclick = () => { PENDING = null; showLogin(""); };
  }
  function showLogin(why) {
    document.title = "บันทึกหน้าจอ";
    const a = store.get("last") || {};
    const msg = why === "expired" ? `สิทธิ์ของคุณหมดอายุเมื่อ ${thaiDate(AUTH && AUTH.until)} ติดต่อผู้ดูแล` : WHY[why] || "";
    page(`<form class="gatecard" id="gForm" autocomplete="on">${EMBLEM}
      <h1>บันทึกหน้าจอ</h1><p>ใส่ชื่อผู้ใช้และอีเมลที่ได้รับ (ชุดเดียวกับชั้นหนังสือเสียง)</p>
      <label>ชื่อผู้ใช้<input id="gName" name="username" autocomplete="username" autocapitalize="none" spellcheck="false" value="${esc(a.name || "")}" required></label>
      <label>อีเมล<input id="gEmail" name="email" type="email" autocomplete="email" autocapitalize="none" spellcheck="false" value="${esc(a.email || "")}" required></label>
      <button class="big" id="gGo" type="submit">เข้าใช้งาน</button>
      <p class="err" id="gErr" role="alert">${esc(msg)}</p></form>`);
    $("#gForm").addEventListener("submit", async e => {
      e.preventDefault();
      const btn = $("#gGo");
      btn.disabled = true;
      btn.textContent = "กำลังตรวจ…";
      $("#gErr").textContent = "";
      let res = "error";
      try {
        res = await enter({ name: $("#gName").value, email: $("#gEmail").value }, await fetchUsers());
        if (res === "revoked") res = "wrong";
      } catch (err) { res = "error"; }
      after(res);
    });
  }

  window.addEventListener("pagehide", () => leave(true));  // the page is closing: the name is free at once
  document.addEventListener("visibilitychange", () => { if (!document.hidden) check(); });
  page('<p class="note">กำลังเปิด…</p>');
  enter(store.get("auth")).then(after);
})();
