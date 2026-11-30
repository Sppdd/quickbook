// Public landing page: the problem, the value, and a live replay of two real reads from the app's test set
// (one passes the math check on-device, one fails, escalates to the cloud and stays flagged for a person).
import "./landing.css";
import { mountExplainer } from "./explainer";

type Row = [item: string, qty: number, price: number, total: number];
interface Scene {
  supplier: string; number: string; date: string; total: number; rows: Row[];
  bad: number | null;            // index of the row whose printed total is wrong
  cloud: boolean;                // math failed -> re-read in the cloud
}
// Real invoices and results from QuickBook test runs (Arabic, IQD).
const SCENES: Scene[] = [
  { supplier: "شركة أسوار للتجارة العامة", number: "4521", date: "2026-11-18", total: 337500, bad: null, cloud: false,
    rows: [["سبوت لايت 10 واط", 24, 3500, 84000], ["شريط ليد 5 متر", 10, 12000, 120000], ["محول كهرباء 12 فولت", 6, 8500, 51000], ["كيبل نحاس 2 ملم", 3, 27500, 82500]] },
  { supplier: "مكتب النور للكهربائيات", number: "773", date: "2026-11-22", total: 115100, bad: 1, cloud: true,
    rows: [["سبوت لايت 10 واط", 12, 3800, 45600], ["مفتاح كهرباء", 20, 1500, 32000], ["بلاك ثلاثي", 15, 2500, 37500]] },
];
const AR = "٠١٢٣٤٥٦٧٨٩";
const ar = (n: number | string) => String(n).replace(/\d/g, (d) => AR[+d]); // invoices print Eastern Arabic digits
const fmt = (n: number) => n.toLocaleString("en-US");

export function mountLanding(root: HTMLElement, h: { onStart: (b: HTMLButtonElement) => void; onSignIn: () => void }) {
  root.innerHTML = `<div class="lp" dir="ltr">
  <header class="lp-nav"><a class="lp-brand" href="#top"><img src="/icon.svg" alt="" width="32" height="32"><span>QuickBook</span></a>
    <nav><a href="#how">How it works</a><a href="#tech">Under the hood</a><a href="https://github.com/Sppdd/quickbook" target="_blank" rel="noopener">GitHub</a>
    <button class="btn ghost" data-signin type="button">Sign in</button></nav></header>

  <section class="lp-hero" id="top">
    <div class="lp-copy">
      <span class="lp-kicker">Firebase AI Logic · Hybrid inference · #BuildHybridAI 2026</span>
      <h1>Paper invoices in.<br><em>Verified data</em> out.</h1>
      <p>Shops buy from dozens of suppliers who hand over printed and handwritten Arabic bills. QuickBook reads them on your own laptop with Gemini Nano, checks every line's math, and only reaches for the cloud when the numbers don't add up.</p>
      <div class="lp-cta"><button class="btn pri big" data-start type="button">Try it now, no account needed</button><button class="btn big" data-signin type="button">Sign in with Google or email</button></div>
      <p class="lp-err err" role="alert"></p>
      <ul class="lp-pills"><li><i class="dot ok"></i>Reads on-device first</li><li><i class="dot warn"></i>Flags lines that don't add up</li><li>Exports CSV / JSON</li></ul>
    </div>
    <div class="lp-demo" aria-label="Replay of two real invoice reads">
      <div class="lp-paper" dir="rtl"><div class="beam"></div>
        <div class="pp-head"><b data-sup></b><span>فاتورة رقم: <i data-num></i></span><span>التاريخ: <i data-date></i></span></div>
        <table><thead><tr><th>المادة</th><th>الكمية</th><th>السعر</th><th>المبلغ</th></tr></thead><tbody data-paper></tbody></table>
        <div class="pp-total">المجموع: <i data-ptotal></i></div>
      </div>
      <div class="lp-panel">
        <ol class="lp-steps">
          <li data-s="0"><span>Prepare image</span><em>1600 px · contrast · blur check</em></li>
          <li data-s="1"><span>Read on-device</span><em>Gemini Nano in Chrome</em></li>
          <li data-s="2"><span>Math check</span><em>qty × price = total · lines = invoice total</em></li>
          <li data-s="3"><span>Re-read in cloud</span><em data-cloudnote>only if the math fails</em></li>
        </ol>
        <pre class="lp-json" data-json aria-hidden="true"></pre>
        <table class="lp-out"><thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th><th></th></tr></thead><tbody data-out></tbody></table>
        <div class="lp-verdict" data-verdict></div>
      </div>
    </div>
  </section>

  <section class="lp-band" id="how">
    <h2>Who it's for</h2>
    <div class="lp-grid2">
      <article><span class="lp-tag">Personal</span><b>Keep track of what you actually pay</b>
        <ul><li>Household and pharmacy bills, in Arabic or English</li><li>Spot when the same item quietly costs more</li><li>Warranty and repair receipts you can search later</li><li>Split shared costs from the line items, not a guessed total</li></ul></article>
      <article><span class="lp-tag">Small business</span><b>Get supplier bills into your books without typing</b>
        <ul><li>Shops buying from 10–50 suppliers, 1,000+ items</li><li>Restaurants buying produce on handwritten market bills</li><li>Contractors collecting material receipts on site</li><li>Catch a supplier's arithmetic mistake before you pay it</li></ul></article>
    </div>
    <h2>The gap in today's tools</h2>
    <p class="lp-sub">Most tools were built for one total per receipt in English. Supplier bills need every line, often in handwritten Arabic, and the numbers have to be right.</p>
    <div class="tbl"><table class="lp-cmp">
      <thead><tr><th>Option</th><th>Every line item</th><th>Handwritten Arabic</th><th>Reads on your device</th><th>Checks the math</th><th>Cost</th></tr></thead>
      <tbody><tr><th>Expense / receipt scanner apps<small>Personal, employees</small></th><td class="p">~</td><td class="n">✕</td><td class="n">✕</td><td class="p">~</td><td>Subscription</td></tr><tr><th>Bill capture in accounting software<small>Small business</small></th><td class="p">~</td><td class="n">✕</td><td class="n">✕</td><td class="p">~</td><td>Subscription + add-on</td></tr><tr><th>Phone scanner &amp; generic OCR apps<small>Personal</small></th><td class="n">✕</td><td class="p">~</td><td class="p">~</td><td class="n">✕</td><td>Free–low</td></tr><tr><th>Document-AI APIs (pay per page)<small>Developers</small></th><td class="y">✓</td><td class="p">~</td><td class="n">✕</td><td class="n">✕</td><td>Per page + dev work</td></tr><tr><th>Typing it into a spreadsheet<small>Everyone, today</small></th><td class="y">✓</td><td class="y">✓</td><td class="y">✓</td><td class="n">✕</td><td>Hours every week</td></tr><tr class="us"><th>QuickBook<small>Personal &amp; small business</small></th><td class="y">✓</td><td class="p">✓ <em>with review</em></td><td class="y">✓</td><td class="y">✓</td><td>On-device reads are free</td></tr></tbody>
    </table></div>
    <p class="muted lp-note">✓ yes · ~ partly or varies by product · ✕ usually not. Categories, not specific products; capabilities vary.</p>
    <h2>The flow</h2>
    <div class="lp-flow">
      <div><span>1</span><b>Phone</b><p>Snap a batch of invoices, or use the laptop's webcam.</p></div>
      <div><span>2</span><b>Laptop reads</b><p>Gemini Nano extracts supplier, date and every line into a fixed JSON schema, on the device.</p></div>
      <div><span>3</span><b>Code checks</b><p>Every line's qty × price and the invoice total are recomputed. Failures go to the cloud once.</p></div>
      <div><span>4</span><b>You approve</b><p>Photo beside an editable table; amber rows first. Only approved data is exported.</p></div>
    </div>
  </section>

  <section class="lp-band" id="tech">
    <h2>Under the hood</h2>
    <p class="lp-sub">Follow one invoice through the real pipeline. Pick a scenario, or click any step.</p>
    <div data-explainer></div>
    <div class="lp-tech">
      <pre class="code">${esc(`// src/extract.ts — one SDK, two engines, one schema per stage
const model = getGenerativeModel(ai, {
  mode: InferenceMode.PREFER_ON_DEVICE,          // Gemini Nano first
  inCloudParams: { model: "gemini-3.8-flash",
    generationConfig: { responseMimeType: "application/json",
                        responseJsonSchema: schema } },
  onDeviceParams: { promptOptions: { responseConstraint: schema } },
});
const copy = await copyAsPrinted(image);        // stage 1: image → strings
const plan = await mapColumns(copy);            // stage 2: text → which column is which
const doc  = buildDoc(copy, plan);              // code copies every number
if (!mathCheck(doc))                            // only then, the cloud:
  twoStage("cloud-only", { model: "gemini-4-hydrogen", thinkingLevel: "HIGH" });`)}</pre>
      <ul class="lp-facts">
        <li><b>Hybrid, visibly.</b> Every scan stores <code>inferenceSource</code> and shows an On-device or Cloud badge, so you know when data left the machine.</li>
        <li><b>Models read, code counts.</b> The model copies the invoice as text and says which column is which; numbers are parsed from the printed cells by code. A cloud model once changed 1,500 to 1,600 to make a row add up. This design makes that impossible.</li>
        <li><b>Escalation by rule, not by vibes.</b> The cloud is called only when qty × price or the invoice total doesn't add up.</li>
        <li><b>Raw and corrected, side by side.</b> Each approved invoice keeps the printed copy next to the human-checked version.</li>
        <li><b>Protected.</b> Firebase App Check (reCAPTCHA Enterprise) guards the Gemini API; Firestore rules scope every invoice to its owner's room.</li>
      </ul>
    </div>
  </section>

  <section class="lp-band lp-end">
    <img src="/icon.svg" alt="" width="64" height="64"><h2>Your invoices, read on your own device.</h2>
    <div class="lp-cta"><button class="btn pri big" data-start type="button">Try it now</button><button class="btn big" data-signin type="button">Sign in</button></div>
    <p class="muted">Open source under Apache 2.0 · <a href="https://github.com/Sppdd/quickbook" target="_blank" rel="noopener">github.com/Sppdd/quickbook</a> · Built with Firebase AI Logic for #BuildHybridAI 2026. Not affiliated with any accounting software vendor.</p>
  </section></div>`;

  root.querySelectorAll<HTMLButtonElement>("[data-start]").forEach((b) => (b.onclick = () => h.onStart(b)));
  root.querySelectorAll<HTMLButtonElement>("[data-signin]").forEach((b) => (b.onclick = h.onSignIn));
  mountExplainer(root.querySelector<HTMLElement>("[data-explainer]")!);
  play(root);
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;");

/** Replays the two scenes in a loop until the landing page is removed. */
async function play(root: HTMLElement) {
  const $ = (s: string) => root.querySelector<HTMLElement>(s)!;
  const alive = () => root.contains($(".lp-demo"));
  const still = matchMedia("(prefers-reduced-motion: reduce)").matches;
  const wait = (ms: number) => new Promise((r) => setTimeout(r, still ? 0 : ms));
  const step = (i: number, state: "" | "run" | "done" | "skip" | "warn") => { const li = $(`[data-s="${i}"]`); li.className = state; };

  for (let n = 0; alive(); n = (n + 1) % SCENES.length) {
    const s = SCENES[n];
    $("[data-sup]").textContent = s.supplier; $("[data-num]").textContent = ar(s.number); $("[data-date]").textContent = ar(s.date.replace(/-/g, "/"));
    $("[data-ptotal]").textContent = ar(s.total);
    $("[data-paper]").innerHTML = s.rows.map((r) => `<tr><td>${r[0]}</td><td>${ar(r[1])}</td><td>${ar(r[2])}</td><td>${ar(r[3])}</td></tr>`).join("");
    $("[data-out]").innerHTML = ""; $("[data-json]").textContent = ""; $("[data-verdict]").className = "lp-verdict"; $("[data-verdict]").innerHTML = "";
    $("[data-cloudnote]").textContent = "only if the math fails";
    [0, 1, 2, 3].forEach((i) => step(i, ""));
    $(".lp-paper").classList.remove("scan"); await wait(400);

    step(0, "run"); await wait(700); step(0, "done");
    step(1, "run"); $(".lp-paper").classList.add("scan");
    // Stream the structured output the way the model returns it: Western digits, numbers as printed.
    const json = JSON.stringify({ supplier: s.supplier, invoiceNumber: s.number, date: s.date, currency: "IQD",
      lines: s.rows.map((r) => ({ itemName: r[0], quantity: r[1], unitPrice: r[2], lineTotal: r[3] })), total: s.total }, null, 1);
    for (let i = 0; i < json.length && alive(); i += 9) { $("[data-json]").textContent = json.slice(0, i); $("[data-json]").scrollTop = 1e6; await wait(16); }
    $("[data-json]").textContent = json;
    const trs = [...root.querySelectorAll<HTMLTableRowElement>("[data-paper] tr")];
    for (const [i, r] of s.rows.entries()) {
      trs[i]?.classList.add("hit");
      $("[data-out]").insertAdjacentHTML("beforeend", `<tr data-r="${i}"><td dir="rtl">${r[0]}</td><td>${r[1]}</td><td>${fmt(r[2])}</td><td>${fmt(r[3])}</td><td class="st"></td></tr>`);
      await wait(380);
    }
    step(1, "done"); $(".lp-paper").classList.remove("scan");

    step(2, "run"); await wait(500);
    for (const [i, r] of s.rows.entries()) {
      const tr = root.querySelector<HTMLElement>(`[data-r="${i}"]`)!, ok = r[1] * r[2] === r[3];
      tr.classList.add(ok ? "ok" : "bad");
      tr.querySelector(".st")!.textContent = ok ? "✓" : `${r[1]} × ${fmt(r[2])} = ${fmt(r[1] * r[2])}`;
      await wait(260);
    }
    if (!s.cloud) {
      step(2, "done"); step(3, "skip"); $("[data-cloudnote]").textContent = "not needed";
      $("[data-verdict]").className = "lp-verdict ok";
      $("[data-verdict]").innerHTML = `<span class="src dev">On-device</span> ${s.rows.length} of ${s.rows.length} rows verified · no data left this laptop`;
    } else {
      step(2, "warn"); await wait(400);
      step(3, "run"); $("[data-cloudnote]").textContent = "gemini-4-hydrogen · thinking HIGH"; await wait(1600);
      step(3, "done"); $("[data-cloudnote]").textContent = "re-read 10.1 s · printed 32,000 kept as printed";
      $("[data-verdict]").className = "lp-verdict warn";
      $("[data-verdict]").innerHTML = `<span class="src cloud">Cloud · escalated</span> ${s.rows.length - 1} of ${s.rows.length} verified · row 2 printed 32,000, which is wrong → a person fixes it`;
    }
    await wait(4200);
  }
}
