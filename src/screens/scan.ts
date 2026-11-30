import { prepare } from "../prep";
import { openAddDialog } from "../capture";
import { addScan, role, watchPresence, watchScans } from "../room";
import { laptopStatus } from "../session";
import type { Scan } from "../types";
import { $, esc, thumbStrip, toast } from "../ui";
import { live } from "../worker";

const svg = (p: string) => `<svg viewBox="0 0 24 24" aria-hidden="true">${p}</svg>`;
const CAM = svg('<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>');
const GAL = svg('<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="9" cy="10" r="2"/><path d="M21 17l-5-5-9 8"/>');
const PLUS = svg('<path d="M12 5v14M5 12h14"/>');

export function mountScan(root: HTMLElement) {
  root.innerHTML = `
  <section class="scan">
    <input id="file" type="file" accept="image/jpeg,image/png,image/*" capture="environment" hidden>
    <input id="gallery" type="file" accept="image/jpeg,image/png,image/*" multiple hidden>
    ${role === "phone" ? `
    <div id="session" class="session card" aria-live="polite"></div>
    <div class="phonecta">
      <label class="bigaction pri" for="file">${CAM}<b>Take photo</b><span>Camera opens; one invoice per photo</span></label>
      <label class="bigaction" for="gallery">${GAL}<b>Choose from gallery</b><span>Pick several photos at once</span></label>
    </div>` : `
    <div class="addcard card" id="drop">
      <div><h2>Add invoices</h2><p class="muted">Webcam, your phone as a camera, or photo files. Each photo is checked for blur and darkness, then read on this laptop.</p></div>
      <button class="btn pri big" id="add" type="button">${PLUS} Add invoices</button>
    </div>`}
    <div id="prep" class="muted" aria-live="polite"></div>
    <div id="live" class="card livecard" hidden></div>
    <div class="card"><div class="cardhead"><h2>Scans</h2><span id="counts" class="muted"></span></div><div id="strip"></div></div>
    <label class="fab" for="${role === "phone" ? "file" : "gallery"}" aria-label="Take a photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></label>
    <label class="opt" ${role === "phone" ? "hidden" : ""}><input type="checkbox" id="ar" ${localStorage.getItem("qb-arabic") === "1" ? "checked" : ""}> Tell the on-device model to expect Arabic</label>
  </section>`;

  $<HTMLInputElement>("#ar").onchange = (e) => localStorage.setItem("qb-arabic", (e.target as HTMLInputElement).checked ? "1" : "0");
  const input = $<HTMLInputElement>("#file"), gallery = $<HTMLInputElement>("#gallery");
  const upload = async (files: File[]) => {
    let n = 0;
    for (const f of files) {
      $("#prep").textContent = `Preparing ${++n} of ${files.length}…`;
      try {
        const p = await prepare(f);
        if (p.warn) toast(`${f.name}: ${p.warn}. It was queued anyway; retake it if the read is poor.`);
        await addScan(p.jpeg, p.thumb, p.ms, p.warn);
      } catch (e) { toast(`${f.name}: ${(e as Error).message}`, "err"); }
    }
    $("#prep").textContent = files.length ? `${files.length} photo${files.length > 1 ? "s" : ""} queued.` : "";
    input.value = ""; gallery.value = "";
  };
  input.onchange = () => upload([...(input.files ?? [])]);
  gallery.onchange = () => upload([...(gallery.files ?? [])]);
  document.getElementById("add")?.addEventListener("click", () => openAddDialog(upload));
  // Dropping photos anywhere on the Scan screen still works on the laptop.
  root.ondragover = (e) => { e.preventDefault(); document.getElementById("drop")?.classList.add("drag"); };
  root.ondragleave = () => document.getElementById("drop")?.classList.remove("drag");
  root.ondrop = (e) => { e.preventDefault(); document.getElementById("drop")?.classList.remove("drag"); upload([...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"))); };

  // Phone: live card saying whether the laptop session is there and reading on-device.
  const renderSession = () => {
    const el = document.getElementById("session"); if (!el) return;
    const l = laptopStatus();
    el.className = `session card ${l.on ? (l.nano ? "on nano" : "on") : "off"}`;
    el.innerHTML = `<i class="dot ${l.on ? "ok" : "off"}"></i><div><b>${esc(l.title)}</b><span class="muted">${esc(l.detail)}</span></div>${l.on && l.nano ? `<span class="src dev">On-device</span>` : l.on ? `<span class="src cloud">Cloud</span>` : ""}`;
  };
  const offP = role === "phone" ? watchPresence(renderSession) : () => {};
  renderSession();

  const renderLive = () => {
    const l = live.cur, el = document.getElementById("live"); if (!el) return;
    el.hidden = !l;
    if (l) el.innerHTML = `<div class="row"><span class="spin" aria-hidden="true"></span><b>${esc(l.stage)}</b></div>
      ${l.thought ? `<p class="thought">${esc(l.thought.slice(-300))}</p>` : ""}<pre class="stream">${esc(l.text.slice(-400))}</pre>`;
  };
  live.on = renderLive; renderLive();

  const off = watchScans((scans: Scan[]) => {
    const el = document.getElementById("strip"); if (!el) return;
    el.innerHTML = thumbStrip(scans);
    const c = (s: Scan["status"]) => scans.filter((x) => x.status === s).length;
    $("#counts").textContent = scans.length ? `${scans.length} total · ${c("queued") + c("reading") + c("escalated")} in progress · ${c("ready")} verified · ${c("needs_review")} need review · ${c("approved")} approved` : "";
  });
  return () => { off(); offP(); live.on = () => {}; };
}
