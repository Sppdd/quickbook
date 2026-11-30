import "./explainer.css";
// "Under the hood" animated explainer: one invoice travelling the real pipeline across three lanes
// (your devices, Firebase, cloud AI). Two scenarios from the test set: the math passes, or it fails and escalates.

type Lane = "dev" | "fb" | "cloud";
type Sc = "pass" | "fail";
interface Step { lane: Lane; title: string; sub: string; who: string; body: (s: Sc) => { out: string; note: string } }

const ROW = { pass: ["سبوت لايت 10 واط", "24", "3500", "84000"], fail: ["مفتاح كهرباء", "20", "1500", "32000"] };
const STEPS: Step[] = [
  { lane: "dev", title: "Capture", sub: "Phone or webcam", who: "Your phone",
    body: () => ({ out: `photo → JPEG ≤ 1600 px\ncontrast boost\nblur ✓  darkness ✓\nsize < 900 KB`, note: "Prepared on the phone before upload; a blurry or dark photo gets a warning so you can retake it." }) },
  { lane: "fb", title: "Queue", sub: "Cloud Firestore", who: "Firebase",
    body: () => ({ out: `rooms/{room}/scans/{id}\n  status: "queued" → "reading"\nrooms/{room}/scanImages/{id}`, note: "The laptop claims each scan in a transaction so only one device reads it. If the laptop is silent for 15 s, the phone reads it in the cloud instead." }) },
  { lane: "dev", title: "Copy as printed", sub: "Gemini Nano · image → JSON", who: "Your laptop (on-device)",
    body: (s) => ({ out: `generateContentStream([prompt, image])\nmode: PREFER_ON_DEVICE\n→ { "columns": ["المادة","الكمية","السعر","المبلغ"],\n    "rows": [ ${JSON.stringify(ROW[s])}, … ] }`, note: "Stage 1 copies the invoice exactly as printed: its own column names, every row, strings only. Structured output is forced by the same JSON Schema on-device (responseConstraint) and in the cloud (responseJsonSchema)." }) },
  { lane: "dev", title: "Map columns", sub: "Gemini Nano · text → plan", who: "Your laptop (on-device)",
    body: () => ({ out: `→ { "columnMap": { "itemName": 0,\n      "quantity": 1, "unitPrice": 2,\n      "lineTotal": 3 },\n    "totalField": "المجموع" }`, note: "Stage 2 is a text-only call over the copied table. It says which printed column is which. It returns a plan, never a number." }) },
  { lane: "dev", title: "Build & check", sub: "Plain code", who: "Your laptop",
    body: (s) => {
      const [, q, p, t] = ROW[s].map(Number), ok = q * p === t;
      return { out: `parseNum("${ROW[s][3]}") → ${t.toLocaleString("en-US")}\n${q} × ${p.toLocaleString("en-US")} = ${(q * p).toLocaleString("en-US")} ${ok ? "✓" : `≠ ${t.toLocaleString("en-US")}  ✗`}\n${ok ? "Σ lines = 337,500 = total ✓" : "math check failed → escalate"}`,
        note: "Every number is copied from the printed cells by code, so no model can change a digit. Code recomputes qty × price for each line and the invoice total." };
    } },
  { lane: "cloud", title: "Re-read", sub: "gemini-4-hydrogen · only if math fails", who: "Cloud AI",
    body: (s) => s === "pass"
      ? { out: `skipped\ninferenceSource: "on_device"`, note: "The math added up, so the invoice never left your devices and no cloud AI was called." }
      : { out: `mode: ONLY_IN_CLOUD\nmodel: gemini-4-hydrogen\nthinkingLevel: HIGH\n→ printed 32000 is still 32000`, note: "Stages 1–2 run once more in the cloud with a stronger model, and code re-checks. The supplier really printed 32,000, so the row stays flagged instead of being 'fixed'." } },
  { lane: "dev", title: "You approve", sub: "Check screen", who: "You",
    body: (s) => s === "pass"
      ? { out: `4 of 4 rows verified\n[ Approve ]  Ctrl+Enter`, note: "The photo sits beside the table. Clean invoices take one click." }
      : { out: `row 2  20 × 1,500 = 30,000\n       printed 32,000  ⚠\n→ edit the cell, checks rerun live`, note: "Amber rows come first. You fix the printed copy cell by cell and the table and checks rebuild from it." } },
  { lane: "fb", title: "Save & export", sub: "Firestore → CSV · JSON", who: "Firebase",
    body: () => ({ out: `invoices/{id}  { raw, corrected }\npriceHistory  + line prices\n→ CSV (Excel-safe) · JSON · As printed\n→ Ask: "spend this month?"`, note: "Only approved invoices are exported. The raw model output is kept beside the corrected version, and Ask answers from code-computed numbers." }) },
];
const LANES: [Lane, string][] = [["dev", "Your devices"], ["fb", "Firebase"], ["cloud", "Cloud AI"]];
const PATH: Record<Sc, number[]> = { pass: [0, 1, 2, 3, 4, 6, 7], fail: [0, 1, 2, 3, 4, 5, 6, 7] };
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

export function mountExplainer(el: HTMLElement) {
  el.innerHTML = `<div class="ex">
    <div class="ex-bar">
      <div class="seg" role="group" aria-label="Scenario"><button type="button" data-sc="pass" aria-pressed="true">Math passes</button><button type="button" data-sc="fail" aria-pressed="false">Math fails</button></div>
      <div class="row"><button class="btn x" type="button" data-nav="-1" aria-label="Previous step">‹</button><button class="btn" type="button" data-play>Pause</button><button class="btn x" type="button" data-nav="1" aria-label="Next step">›</button></div>
    </div>
    <div class="ex-map">
      <svg class="ex-wire" aria-hidden="true"><polyline class="all"/><polyline class="lit"/></svg>
      ${LANES.map(([l, name], r) => `<div class="ex-lane" style="grid-row:${r + 1}"><span>${name}</span></div>`).join("")}
      ${STEPS.map((s, i) => `<button type="button" class="ex-node ${s.lane}" data-i="${i}" style="grid-column:${i + 2};grid-row:${LANES.findIndex(([l]) => l === s.lane) + 1}">
        <b>${i + 1}</b><span>${s.title}</span><em>${s.sub}</em></button>`).join("")}
      <i class="ex-packet" aria-hidden="true"></i>
    </div>
    <div class="ex-detail" aria-live="polite"></div>
  </div>`;
  const map = el.querySelector<HTMLElement>(".ex-map")!, nodes = [...el.querySelectorAll<HTMLButtonElement>(".ex-node")];
  const packet = el.querySelector<HTMLElement>(".ex-packet")!, detail = el.querySelector<HTMLElement>(".ex-detail")!;
  let sc: Sc = "pass", pos = 0, playing = !matchMedia("(prefers-reduced-motion: reduce)").matches, timer = 0;

  const center = (i: number) => {
    const m = map.getBoundingClientRect(), b = nodes[i].getBoundingClientRect();
    return [b.left - m.left + b.width / 2, b.top - m.top + b.height / 2];
  };
  const draw = () => {
    const path = PATH[sc], pts = path.map(center), here = path[pos];
    const svg = el.querySelector("svg")!; svg.setAttribute("viewBox", `0 0 ${map.clientWidth} ${map.clientHeight}`);
    svg.querySelector(".all")!.setAttribute("points", pts.map((p) => p.join(",")).join(" "));
    svg.querySelector(".lit")!.setAttribute("points", pts.slice(0, pos + 1).map((p) => p.join(",")).join(" "));
    const [x, y] = center(here); packet.style.transform = `translate(${x}px, ${y}px)`;
    packet.className = `ex-packet ${STEPS[here].lane}`;
    nodes.forEach((n, i) => {
      n.classList.toggle("on", i === here); n.classList.toggle("past", path.indexOf(i) >= 0 && path.indexOf(i) < pos);
      n.classList.toggle("off", !path.includes(i)); n.setAttribute("aria-current", String(i === here));
    });
    const s = STEPS[here], b = s.body(sc);
    detail.innerHTML = `<div class="ex-dh"><span class="ex-n">${here + 1}/${STEPS.length}</span><b>${s.title}</b><span class="src ${s.lane === "cloud" ? "cloud" : s.lane === "fb" ? "fb" : "dev"}">${s.who}</span></div>
      <div class="ex-db"><pre class="code">${esc(b.out)}</pre><p>${esc(b.note)}</p></div>`;
  };
  const go = (p: number) => { const n = PATH[sc].length; pos = (p + n) % n; draw(); };
  const tick = () => { clearTimeout(timer); if (playing) timer = window.setTimeout(() => { if (!el.isConnected) return; go(pos + 1); tick(); }, 3200); };

  el.querySelectorAll<HTMLButtonElement>("[data-sc]").forEach((b) => (b.onclick = () => {
    sc = b.dataset.sc as Sc; el.querySelectorAll("[data-sc]").forEach((x) => x.setAttribute("aria-pressed", String(x === b))); go(0); tick();
  }));
  el.querySelectorAll<HTMLButtonElement>("[data-nav]").forEach((b) => (b.onclick = () => { playing = false; setPlay(); go(pos + Number(b.dataset.nav)); }));
  const setPlay = () => { el.querySelector("[data-play]")!.textContent = playing ? "Pause" : "Play"; tick(); };
  el.querySelector<HTMLButtonElement>("[data-play]")!.onclick = () => { playing = !playing; setPlay(); };
  nodes.forEach((n) => (n.onclick = () => {
    const i = Number(n.dataset.i);
    if (!PATH[sc].includes(i)) { sc = "fail"; el.querySelectorAll("[data-sc]").forEach((x) => x.setAttribute("aria-pressed", String((x as HTMLElement).dataset.sc === "fail"))); }
    playing = false; setPlay(); go(PATH[sc].indexOf(i));
  }));
  new ResizeObserver(draw).observe(map);
  setPlay(); draw();
}
