import "./style.css";
import { DEFAULT_CLOUD_MODEL, initDevice } from "./extract";
import { ready } from "./firebase";
import { beat, createRoom, join, laptopOnline, leave, newCode, role, roomId, watchRoom } from "./room";
import { $, esc, toast } from "./ui";
import { startWorker } from "./worker";
import { mountScan } from "./screens/scan";
import { mountCheck } from "./screens/check";
import { mountExport } from "./screens/export";
import { mountAsk, startAnswerer } from "./screens/ask";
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
    <a class="brand" href="#/scan"><span class="logo">QB</span><span>QuickBook</span></a>
    <nav class="tabs">${[["scan", "Scan"], ["check", "Check"], ["export", "Export"], ["ask", "Ask"], ["lab", "Lab"]].map(([k, l]) => `<a href="#/${k}" data-r="${k}">${l}</a>`).join("")}</nav>
    <div class="right">
      <button id="dev" class="chip neutral" type="button"></button>
      <span id="peer" class="peer"></span>
      ${role === "laptop" ? `<button id="pair" class="btn ghost" type="button">Pair phone</button>` : ""}
      <button id="dir" class="btn ghost" type="button" title="Switch layout direction">${document.documentElement.dir === "rtl" ? "EN" : "ع"}</button>
      <button id="leave" class="btn ghost" type="button" title="Leave this room">⎋</button>
    </div>
  </header>
  <div id="banner"></div>
  <main id="view"></main>`;
  $("#dir").onclick = () => { setDir(document.documentElement.dir === "rtl" ? "ltr" : "rtl"); $("#dir").textContent = document.documentElement.dir === "rtl" ? "EN" : "ع"; };
  $("#leave").onclick = () => confirm("Leave this room on this device? Data stays in the room.") && leave();
  $("#dev").onclick = async () => {
    if (devState === "unsupported" || devState === "unavailable") return toast($("#dev").title || "On-device isn't available here; cloud is used.");
    const el = $("#dev");
    try { await initDevice("prefer-device", localStorage.getItem("qb-arabic") === "1", (p) => (el.textContent = `Downloading ${Math.round(p * 100)}%`)); toast("On-device model ready", "ok"); }
    catch (e) { toast("On-device model not available, cloud will be used. " + (e as Error).message, "err"); }
    refreshDevice();
  };
  document.getElementById("pair")?.addEventListener("click", async () => {
    try {
      const code = await newCode();
      const d = document.createElement("dialog"); d.className = "modal";
      d.innerHTML = `<h3>Pair a phone</h3><p>On the phone, open <b>${esc(location.origin)}</b>, choose “This is my phone”, and enter:</p>
        <div class="code">${code}</div><p class="muted">Valid for 10 minutes.</p><form method="dialog"><button class="btn pri">Done</button></form>`;
      document.body.append(d); d.showModal(); d.onclose = () => d.remove();
    } catch (e) { toast("Could not make a code: " + (e as Error).message, "err"); }
  });
  const peer = () => {
    const on = laptopOnline();
    $("#peer").innerHTML = role === "laptop" ? `<i class="dot ok"></i>Reader on` : `<i class="dot ${on ? "ok" : "off"}"></i>${on ? "Laptop online" : "Laptop offline · cloud"}`;
    $("#banner").innerHTML = navigator.onLine ? "" : `<div class="banner warn">You're offline. Photos are kept and upload when the connection returns.</div>`;
  };
  watchRoom(peer); setInterval(peer, 3000); addEventListener("online", peer); addEventListener("offline", peer); peer();
  refreshDevice();
}

let cleanup: (() => void) | void;
function route() {
  const [, name = "scan", arg] = location.hash.split("/");
  document.querySelectorAll<HTMLAnchorElement>(".tabs a").forEach((a) => a.classList.toggle("on", a.dataset.r === name));
  cleanup?.(); const v = $("#view"); v.innerHTML = ""; v.className = name === "lab" ? "lab" : "";
  const screens: Record<string, (r: HTMLElement, a?: string) => (() => void) | void> = { scan: mountScan, check: mountCheck, export: mountExport, ask: mountAsk, lab: (r) => mountLab(r) };
  cleanup = (screens[name] ?? mountScan)(v, arg);
}

function onboarding() {
  app.innerHTML = `<div class="onboard">
    <div class="hero"><span class="logo big">QB</span><h1>QuickBook</h1>
    <p>Paper and handwritten supplier invoices in, checked data out. Read privately on your own device; the cloud only when the math fails.</p></div>
    <div class="cards">
      <button class="pick" id="laptop"><b>This is my laptop</b><span>It reads invoices with Gemini Nano and is where you check and export.</span></button>
      <div class="pick"><b>This is my phone</b><span>It takes photos and sends them to the laptop.</span>
        <form id="join" class="row"><input id="code" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" placeholder="6-digit code" required aria-label="Pairing code"><button class="btn pri">Join</button></form></div>
    </div><p id="err" class="err" role="alert"></p></div>`;
  $("#laptop").onclick = async () => { try { await createRoom(); start(); } catch (e) { $("#err").textContent = setupHint(e); } };
  $("#join").onsubmit = async (e) => { e.preventDefault(); try { await join($<HTMLInputElement>("#code").value); start(); } catch (x) { $("#err").textContent = setupHint(x); } };
}
const setupHint = (e: unknown) => {
  const m = (e as Error).message ?? String(e);
  return m.includes("auth/") ? "Sign-in failed: enable Anonymous sign-in in Firebase Console → Authentication. (" + m + ")" : m;
};

function start() {
  shell();
  if (role === "laptop") beat();
  startWorker(); startAnswerer();
  addEventListener("hashchange", route); route();
}

ready.then(() => (roomId && role ? start() : onboarding())).catch((e) => { onboarding(); $("#err").textContent = setupHint(e); });
