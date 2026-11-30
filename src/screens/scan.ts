import { prepare } from "../prep";
import { addScan, role, watchScans } from "../room";
import type { Scan } from "../types";
import { $, esc, thumbStrip, toast } from "../ui";
import { live } from "../worker";

export function mountScan(root: HTMLElement) {
  root.innerHTML = `
  <section class="scan">
    <label class="capture" for="file">
      <input id="file" type="file" accept="image/jpeg,image/png,image/*" ${role === "phone" ? 'capture="environment"' : ""} multiple>
      <span class="cam" aria-hidden="true">📷</span>
      <b>${role === "phone" ? "Take a photo of an invoice" : "Drop or choose invoice photos"}</b>
      <span class="muted">Batch: pick 20 or more at once. Flat, bright, the whole page in frame.</span>
    </label>
    <div id="prep" class="muted" aria-live="polite"></div>
    <div id="live" class="card livecard" hidden></div>
    <div class="card"><div class="cardhead"><h2>Scans</h2><span id="counts" class="muted"></span></div><div id="strip"></div></div>
    <label class="fab" for="file" aria-label="Take a photo"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></label>
    <label class="opt"><input type="checkbox" id="ar" ${localStorage.getItem("qb-arabic") === "1" ? "checked" : ""}> Tell the on-device model to expect Arabic</label>
  </section>`;

  $<HTMLInputElement>("#ar").onchange = (e) => localStorage.setItem("qb-arabic", (e.target as HTMLInputElement).checked ? "1" : "0");
  const input = $<HTMLInputElement>("#file");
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
    input.value = "";
  };
  input.onchange = () => upload([...(input.files ?? [])]);
  const cap = $(".capture");
  cap.ondragover = (e) => { e.preventDefault(); cap.classList.add("drag"); };
  cap.ondragleave = () => cap.classList.remove("drag");
  cap.ondrop = (e) => { e.preventDefault(); cap.classList.remove("drag"); upload([...(e.dataTransfer?.files ?? [])].filter((f) => f.type.startsWith("image/"))); };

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
  return () => { off(); live.on = () => {}; };
}
