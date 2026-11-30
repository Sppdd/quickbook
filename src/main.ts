import "./style.css";
import { DEFAULT_CLOUD_MODEL, initDevice } from "./extract";
import { auth, authReady } from "./firebase";
import { mountAuth, signOutAll } from "./auth";
import { accountRoom, rememberRoom, beat, createRoom, join, useRoom, leave, newCode, role, roomId, watchPresence, watchScans } from "./room";
import { dev, laptopStatus, phones } from "./session";
import { signInAnonymously } from "firebase/auth";
import { $, esc, toast } from "./ui";
import { startWorker } from "./worker";
import { mountScan } from "./screens/scan";
import { mountCheck } from "./screens/check";
import { mountExport } from "./screens/export";
import { mountAsk } from "./screens/ask";
import { mountDocs } from "./screens/docs";
import { mountLab } from "./lab";

const app = $("#app");

// ---- language / direction (RTL first)
const setDir = (d: string) => { document.documentElement.dir = d; document.documentElement.lang = d === "rtl" ? "ar" : "en"; localStorage.setItem("qb-dir", d); };
setDir(localStorage.getItem("qb-dir") ?? "rtl");

// ---- on-device status
export let devState = "unsupported";
async function refreshDevice() {
  try {
    devState = "LanguageModel" in self
      ? await (self as any).LanguageModel.availability({ expectedInputs: [{ type: "text" }, { type: "image" }], expectedOutputs: [{ type: "text" }] })
      : "unsupported";
  } catch { devState = "unsupported"; }
  dev.state = devState;
  const el = document.getElementById("dev"); if (!el) return;
  const map: Record<string, [string, string]> = {
    available: ["ok", "Gemini Nano ready"], downloadable: ["warn", "Download on-device model"], downloading: ["warn", "Model downloading…"],
    unavailable: ["neutral", "On-device unavailable"], unsupported: ["neutral", role === "phone" ? "Phone: cloud reads" : "On-device off"],
  };
  const [cls, txt] = map[devState] ?? map.unsupported;
  el.className = "chip " + cls; el.textContent = txt;
  el.title = devState === "unsupported" && role !== "phone"
    ? "Use Chrome 139+ on desktop and enable chrome://flags/#prompt-api-for-gemini-nano-multimodal-input, then restart. Cloud (" + DEFAULT_CLOUD_MODEL + ") is used meanwhile."
    : "";
}

function shell() {
  app.innerHTML = `
  <header class="top">
    <a class="brand" href="#/scan"><span class="logo">QB</span><span>QuickBook<small>HYBRID INVOICE READER</small></span></a>
    <nav class="tabs" aria-label="Sections">${[...TABS, LAB].map(([k, l, icon]) => `<a href="#/${k}" data-r="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${l}</span>${k === "check" ? `<b class="nbadge" data-badge hidden></b>` : ""}</a>`).join("")}</nav>
    <div class="right">
      <button id="dev" class="chip neutral" type="button" ${role === "phone" ? "hidden" : ""}></button>
      <span id="peer" class="peer"></span>
      ${role === "laptop" ? `<button id="pair" class="btn ghost" type="button">Pair phone</button>` : ""}
      <details class="more"><summary class="btn ghost" aria-label="More">⋯</summary><div class="menu">
        <button id="dir" class="btn ghost" type="button">${document.documentElement.dir === "rtl" ? "English layout (LTR)" : "Arabic layout (RTL)"}</button>
        ${role === "laptop" ? `<button id="pair2" class="btn ghost phone-only" type="button">Pair phone</button>` : ""}
        <a class="btn ghost" href="#/lab">Lab: templates &amp; transcribe</a>
        <div class="who muted">${auth.currentUser?.isAnonymous ? "Guest (not saved to an account)" : esc(auth.currentUser?.email ?? auth.currentUser?.displayName ?? "Signed in")}</div>
        ${auth.currentUser?.isAnonymous ? `<button id="upgrade" class="btn ghost" type="button">Save to an account…</button>` : ""}
        <button id="signout" class="btn ghost" type="button">Sign out</button>
        <button id="leave" class="btn ghost" type="button">Leave this room</button>
      </div></details>
    </div>
  </header>
  <div id="banner"></div>
  <main id="view"></main>
  <nav class="bottomnav" aria-label="Sections">${TABS.map(([k, l, icon]) => `<a href="#/${k}" data-r="${k}"><svg viewBox="0 0 24 24" aria-hidden="true">${icon}</svg><span>${l}</span>${k === "check" ? `<b class="nbadge" data-badge hidden></b>` : ""}</a>`).join("")}</nav>`;
  // One scans listener for the Check badge (to-review count) on both top and bottom nav.
  watchScans((list) => {
    const n = list.filter((x) => x.status === "needs_review" || x.status === "ready").length;
    document.querySelectorAll<HTMLElement>("[data-badge]").forEach((b) => { b.hidden = !n; b.textContent = String(n); });
  });
  document.addEventListener("click", (e) => { const m = document.querySelector<HTMLDetailsElement>("details.more"); if (m?.open && !m.contains(e.target as Node)) m.open = false; });
  $("#dir").onclick = () => { setDir(document.documentElement.dir === "rtl" ? "ltr" : "rtl"); $("#dir").textContent = document.documentElement.dir === "rtl" ? "English layout (LTR)" : "Arabic layout (RTL)"; };
  $("#signout").onclick = () => (!auth.currentUser?.isAnonymous || confirm("You're a guest: after signing out you can't get back to this room unless you pair again. Sign out?")) && signOutAll();
  document.getElementById("upgrade")?.addEventListener("click", () => mountAuth(app, () => location.reload(), true));
  $("#leave").onclick = () => confirm("Leave this room on this device? Data stays in the room.") && leave();
  $("#dev").onclick = async () => {
    if (devState === "unsupported" || devState === "unavailable") return toast($("#dev").title || "On-device isn't available here; cloud is used.");
    const el = $("#dev");
    try { await initDevice("prefer-device", localStorage.getItem("qb-arabic") === "1", (p) => (el.textContent = `Downloading ${Math.round(p * 100)}%`)); toast("On-device model ready", "ok"); }
    catch (e) { toast("On-device model not available, cloud will be used. " + (e as Error).message, "err"); }
    refreshDevice();
  };
  document.getElementById("pair2")?.addEventListener("click", () => $("#pair").click());
  document.getElementById("pair")?.addEventListener("click", async () => {
    try {
      const code = await newCode();
      const d = document.createElement("dialog"); d.className = "modal";
      d.innerHTML = `<h3>Pair a phone</h3><p>On the phone, open <b>${esc(location.origin)}</b>, sign in with the same account (no code needed), or choose “This is my phone” and enter:</p>
        <div class="code">${code}</div><p class="muted">Valid for 10 minutes.</p><form method="dialog"><button class="btn pri">Done</button></form>`;
      document.body.append(d); d.showModal(); d.onclose = () => d.remove();
    } catch (e) { toast("Could not make a code: " + (e as Error).message, "err"); }
  });
  const peer = () => {
    if (role === "laptop") { const n = phones().length; $("#peer").innerHTML = `<i class="dot ok"></i>Reader on${n ? ` · ${n} phone${n > 1 ? "s" : ""} connected` : ""}`; }
    else { const l = laptopStatus(); $("#peer").innerHTML = `<i class="dot ${l.on ? "ok" : "off"}"></i>${l.on ? (l.nano ? "Laptop · on-device" : "Laptop online") : "Laptop offline · cloud"}`; }
    $("#banner").innerHTML = navigator.onLine ? "" : `<div class="banner warn">You're offline. Photos are kept and upload when the connection returns.</div>`;
  };
  watchPresence(peer); addEventListener("online", peer); addEventListener("offline", peer); peer();
  refreshDevice();
}

// Bottom nav for phones (Lab lives in the ⋯ menu there). Icons are simple inline strokes.
const TABS: [string, string, string][] = [
  ["scan", "Scan", '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>'],
  ["check", "Check", '<path d="M5 4h14v16H5z"/><path d="M8 12l3 3 5-6"/>'],
  ["export", "Export", '<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>'],
  ["docs", "Docs", '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/><path d="M10 13h6M10 17h6"/>'],
  ["ask", "Ask", '<path d="M4 5h16v11H9l-5 4z"/>'],
];

const LAB: [string, string, string] = ["lab", "Lab", '<path d="M9 3h6"/><path d="M10 3v6l-5 9a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-9V3"/>'];

let cleanup: (() => void) | void;
function route() {
  const [, name = "scan", arg] = location.hash.split("/");
  document.querySelectorAll<HTMLAnchorElement>(".tabs a, .bottomnav a").forEach((a) => { const on = a.dataset.r === name; a.classList.toggle("on", on); on ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"); });
  document.querySelector<HTMLDetailsElement>("details.more")?.removeAttribute("open");
  document.body.dataset.screen = name;
  cleanup?.(); const v = $("#view"); v.innerHTML = ""; v.className = name === "lab" ? "lab" : "";
  const screens: Record<string, (r: HTMLElement, a?: string) => (() => void) | void> = { scan: mountScan, check: mountCheck, export: mountExport, docs: mountDocs, ask: mountAsk, lab: (r) => mountLab(r) };
  cleanup = (screens[name] ?? mountScan)(v, arg);
}

/** Same account on a new device: the room is known, only ask what this device is for. */
function pickRole(id: string) {
  // A touch device without the Prompt API is a phone: go straight to taking photos.
  if (matchMedia("(pointer: coarse)").matches && !("LanguageModel" in self)) { useRoom(id, "phone"); return start(); }
  app.innerHTML = `<div class="onboard"><div class="hero"><span class="logo big">QB</span><h1>Welcome back</h1>
    <p>${esc(auth.currentUser?.email ?? "")} · your invoices are ready. What is this device for?</p></div>
    <div class="cards"><button class="pick" data-r="laptop"><b>Read and check</b><span>Laptop with Chrome: reads with Gemini Nano, check and export.</span></button>
    <button class="pick" data-r="phone"><b>Take photos</b><span>Phone: capture invoices; the laptop reads them.</span></button></div></div>`;
  app.querySelectorAll<HTMLButtonElement>("[data-r]").forEach((b) => (b.onclick = () => { useRoom(id, b.dataset.r as "laptop" | "phone"); start(); }));
}

function onboarding() {
  app.innerHTML = `<div class="onboard">
    <div class="hero"><span class="logo big">QB</span><h1>QuickBook</h1>
    <p>Paper and handwritten supplier invoices in, checked data out. Read privately on your own device; the cloud only when the math fails.</p></div>
    <div class="cards">
      <button class="pick" id="laptop"><b>This is my laptop</b><span>It reads invoices with Gemini Nano and is where you check and export.</span></button>
      <div class="pick"><b>This is my phone</b><span>It takes photos and sends them to the laptop.</span>
        <form id="join" class="row"><input id="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit code" required aria-label="Pairing code"><button class="btn pri">Join</button></form></div>
    </div><p id="err" class="err" role="alert"></p>
    <p class="guest muted">${auth.currentUser?.isAnonymous ? "Using QuickBook as a guest." : `Signed in as ${esc(auth.currentUser?.email ?? "")}.`} <button class="btn ghost" id="so" type="button">Sign out</button></p></div>`;
  $("#so").onclick = () => signOutAll();
  $("#laptop").onclick = async () => { try { await createRoom(); start(); } catch (e) { $("#err").textContent = setupHint(e); } };
  $("#join").onsubmit = async (e) => { e.preventDefault(); try { await join($<HTMLInputElement>("#code").value); start(); } catch (x) { $("#err").textContent = setupHint(x); } };
}
const setupHint = (e: unknown) => {
  const m = (e as Error).message ?? String(e);
  return m.includes("auth/") ? "Sign-in failed: enable Anonymous sign-in in Firebase Console → Authentication. (" + m + ")" : m;
};

function start() {
  shell();
  beat(() => dev.state);
  startWorker();
  addEventListener("hashchange", route); route();
}

async function afterSignIn() {
  if (roomId && role) { if (!auth.currentUser?.isAnonymous) rememberRoom().catch(() => {}); return start(); }
  try { const r = await accountRoom(); return r ? pickRole(r.roomId) : onboarding(); }
  catch (e) { onboarding(); $("#err").textContent = setupHint(e); }
}
// A QR link from the laptop: #/join/123456 joins that room as a phone (as a guest if not signed in).
const joinCode = location.hash.match(/^#\/join\/(\d{6})$/)?.[1];
async function joinFromLink(code: string) {
  try {
    if (!auth.currentUser) await signInAnonymously(auth);
    await join(code); location.hash = "#/scan"; start();
  } catch (e) { onboarding(); $("#err").textContent = setupHint(e); }
}
authReady.then((u) => (joinCode ? joinFromLink(joinCode) : u ? afterSignIn() : mountAuth(app, afterSignIn)));
