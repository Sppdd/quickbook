// Lab: the v1 workbench (templates/region editor, transcribe-as-printed, local-only items). Kept as an advanced tool.
import { DEFAULT_CLOUD_MODEL, crop, dataUrl, detect, initDevice, scan, transcribe, type Mode, type Opts } from "./extract";
import { download, transcriptRows } from "./csv";
import { change, deleteTranscript, load, saveDoc, saveTranscript } from "./store";
import { validate } from "./validate";
import { blankTemplate, loadTemplates, saveTemplates, type Rect, type Template } from "./templates";
import type { Doc, Line, Source, Transcript } from "./types";

const $ = <T extends HTMLElement>(s: string) => document.querySelector<T>(s)!;
export function mountLab(app: HTMLElement) {
app.innerHTML = `
<nav class="labnav"><button data-t="scan" class="on">Scan</button><button data-t="trans">Transcripts</button><button data-t="items">Items</button><button data-t="docs">Documents</button><button id="rtl">RTL</button></nav>
<section id="scan">
  <div class="card row" id="status"><span id="dev" class="chip"></span><span id="route" class="muted"></span></div>
  <div class="card row">
    <input type="file" id="file" accept="image/*" capture="environment">
    <select id="kind" title="What to produce"><option value="transcribe">Transcribe as printed</option><option value="structured">Structured items &amp; prices</option></select>
    <select id="mode"><option value="prefer-device">Prefer on-device</option><option value="prefer-cloud">Prefer cloud</option></select>
    <input id="cloud" value="${DEFAULT_CLOUD_MODEL}" title="Cloud model (use a stronger one for handwriting)" size="22">
    <button id="dl">Download on-device model</button><progress id="prog" max="1" value="0" hidden></progress>
  </div>
  <div class="card row">
    <select id="tpl"></select><button id="edit">Template…</button>
    <label><input type="checkbox" id="ar"> Arabic hint (on-device)</label>
    <label><input type="checkbox" id="think" checked> Show thinking (cloud)</label>
    <button id="go" class="pri" disabled>Scan</button><span id="badge"></span>
  </div>
  <div id="live" class="card" hidden><ul id="log" class="log"></ul><div id="thought" class="thought"></div><pre id="stream"></pre><div id="result"></div></div>
  <div id="msg" class="msg"></div>
  <div id="work" class="split" hidden>
    <div class="card"><div class="pv"><img id="img" class="prev" alt="receipt"><canvas id="cv"></canvas></div></div>
    <div>
      <div class="card" id="tplpanel" hidden></div>
      <div class="card" id="form" hidden></div>
    </div>
  </div>
</section>
<section id="trans" hidden></section><section id="items" hidden></section><section id="docs" hidden></section>`;

let bmp: ImageBitmap | null = null, cur: Doc | null = null, curT: Transcript | null = null, editing: Template | null = null;
let drawKey: "header" | "table" | "footer" = "table";
const msg = (t: string) => ($("#msg").textContent = t);

app.querySelectorAll<HTMLButtonElement>("nav button[data-t]").forEach((b) => (b.onclick = () => {
  app.querySelectorAll("nav button[data-t]").forEach((x) => x.classList.toggle("on", x === b));
  for (const s of ["scan", "trans", "items", "docs"]) $("#" + s).hidden = s !== b.dataset.t;
  if (b.dataset.t === "trans") renderTranscripts();
  if (b.dataset.t === "items") renderItems();
  if (b.dataset.t === "docs") renderDocs();
}));
$("#rtl").onclick = () => { const d = document.documentElement; d.dir = d.dir === "rtl" ? "ltr" : "rtl"; };

const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
let devAvail = "unsupported";
async function refreshStatus() {
  try { devAvail = "LanguageModel" in self ? await (self as any).LanguageModel.availability({ expectedInputs: [{ type: "text" }, { type: "image" }], expectedOutputs: [{ type: "text" }] }) : "unsupported"; }
  catch { devAvail = "unsupported"; }
  const [cls, txt] = ({ available: ["ok", "On-device model ready"], downloadable: ["warn", "On-device model not downloaded yet"], downloading: ["warn", "On-device model downloading…"], unavailable: ["bad", "On-device unavailable (flag off or unsupported device)"] } as Record<string, string[]>)[devAvail] ?? ["bad", "On-device API not found in this browser"];
  $("#dev").className = "chip " + cls; $("#dev").textContent = txt;
  const cloud = $<HTMLInputElement>("#cloud").value.trim() || DEFAULT_CLOUD_MODEL;
  $("#route").textContent = mode() === "prefer-cloud" ? `Scans run in the cloud (${cloud}) first.`
    : devAvail === "available" ? `Scans run on-device; the cloud (${cloud}) is used only if the result looks wrong.`
    : `On-device isn't ready, so scans will fall back to the cloud (${cloud}).`;
}

const mode = () => $<HTMLSelectElement>("#mode").value as Mode;

// ---- templates
function fillTplSelect(sel?: string) {
  const t = loadTemplates();
  $("#tpl").innerHTML = `<option value="auto">Auto-detect template</option><option value="none">No template (whole page)</option>` +
    t.map((x) => `<option value="${x.id}">${x.supplier}</option>`).join("");
  if (sel) $<HTMLSelectElement>("#tpl").value = sel;
}
fillTplSelect();
$("#mode").onchange = refreshStatus; $("#cloud").onchange = refreshStatus; refreshStatus();

const COLORS = { header: "#2563eb", table: "#16a34a", footer: "#d97706" };
const cv = $<HTMLCanvasElement>("#cv"), img = $<HTMLImageElement>("#img");
function paint(live?: Rect) {
  const c = cv.getContext("2d")!; c.clearRect(0, 0, cv.width, cv.height);
  if (!editing) return;
  const all: [string, Rect | undefined][] = [...Object.entries(editing.regions) as [string, Rect][], ["live", live]];
  for (const [k, r] of all) {
    if (!r) continue;
    c.strokeStyle = c.fillStyle = (COLORS as any)[k] ?? COLORS[drawKey]; c.lineWidth = 2;
    c.strokeRect(r[0] * cv.width, r[1] * cv.height, r[2] * cv.width, r[3] * cv.height);
    c.font = "14px sans-serif"; c.fillText(k === "live" ? drawKey : k, r[0] * cv.width + 4, r[1] * cv.height + 16);
  }
}
new ResizeObserver(() => { cv.width = img.clientWidth; cv.height = img.clientHeight; paint(); }).observe(img);
let start: [number, number] | null = null;
const pos = (e: PointerEvent): [number, number] => { const b = cv.getBoundingClientRect(); return [Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), Math.min(1, Math.max(0, (e.clientY - b.top) / b.height))]; };
const rect = (a: [number, number], b: [number, number]): Rect => [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1])];
cv.onpointerdown = (e) => { if (editing) { start = pos(e); cv.setPointerCapture(e.pointerId); } };
cv.onpointermove = (e) => { if (start) paint(rect(start, pos(e))); };
cv.onpointerup = (e) => {
  if (!start || !editing) return;
  const r = rect(start, pos(e)); start = null;
  if (r[2] > 0.02 && r[3] > 0.01) editing.regions[drawKey] = r;
  paint();
};

function renderTplPanel() {
  const t = editing!, p = $("#tplpanel"); p.hidden = false; $("#form").hidden = true;
  p.innerHTML = `<h3>Template</h3>
  <p>Drag on the image to draw each region. Pick which one first.</p>
  <div class="row">${(["header", "table", "footer"] as const).map((k) => `<label><input type="radio" name="rk" value="${k}" ${k === drawKey ? "checked" : ""}><span style="color:${COLORS[k]}">${k}</span> ${t.regions[k] ? "✓" : ""}</label>`).join("")}<button id="clr">Clear region</button></div>
  <label>Supplier name<br><input id="t-sup" value="${t.supplier}"></label>
  <label>Table columns, reading order (itemCode, itemName, unit, quantity, unitPrice, lineTotal, lineType, ignore)<br><input id="t-col" value="${t.columns}" style="width:100%"></label>
  <label>Table slices (rows are read a few at a time)<br><input id="t-str" type="number" min="1" max="10" value="${t.strips}"></label>
  <label>Rules for the model<br><textarea id="t-notes" rows="3" style="width:100%">${t.notes}</textarea></label>
  <div class="row"><button id="t-save" class="pri">Save template</button><button id="t-del">Delete</button><button id="t-close">Close</button></div>`;
  p.querySelectorAll<HTMLInputElement>("[name=rk]").forEach((r) => (r.onchange = () => (drawKey = r.value as typeof drawKey)));
  $("#clr").onclick = () => { delete t.regions[drawKey]; paint(); renderTplPanel(); };
  $("#t-close").onclick = closeTpl;
  $("#t-del").onclick = () => { saveTemplates(loadTemplates().filter((x) => x.id !== t.id)); fillTplSelect("auto"); closeTpl(); };
  $("#t-save").onclick = () => {
    t.supplier = $<HTMLInputElement>("#t-sup").value.trim(); t.columns = $<HTMLInputElement>("#t-col").value.trim();
    t.strips = Math.max(1, +$<HTMLInputElement>("#t-str").value || 1); t.notes = $<HTMLTextAreaElement>("#t-notes").value.trim();
    if (!t.supplier) return msg("Give the template a supplier name.");
    const all = loadTemplates().filter((x) => x.id !== t.id); saveTemplates([...all, t]); fillTplSelect(t.id); msg("Template saved."); closeTpl();
  };
}
function closeTpl() { editing = null; $("#tplpanel").hidden = true; $("#form").hidden = !(cur || curT); paint(); }
$("#edit").onclick = () => {
  if (!bmp) return msg("Choose an image first.");
  const id = $<HTMLSelectElement>("#tpl").value;
  editing = structuredClone(loadTemplates().find((x) => x.id === id) ?? blankTemplate());
  renderTplPanel(); paint();
};

// ---- scan
$("#file").onchange = async (e) => {
  const f = (e.target as HTMLInputElement).files?.[0]; if (!f) return;
  bmp = await createImageBitmap(f);
  img.src = URL.createObjectURL(f);
  $<HTMLButtonElement>("#go").disabled = false; $("#work").hidden = false; $("#form").hidden = true; cur = null; curT = null; msg("");
};

$("#dl").onclick = async () => {
  if (!("LanguageModel" in self)) return msg("On-device AI unavailable: use Chrome 139+ desktop and enable chrome://flags/#prompt-api-for-gemini-nano-multimodal-input, then restart. Cloud mode still works.");
  const p = $<HTMLProgressElement>("#prog"); p.hidden = false;
  try { await initDevice(mode(), $<HTMLInputElement>("#ar").checked, (v) => (p.value = v)); msg("On-device model ready."); }
  catch (e) { msg("On-device model not available, cloud fallback will be used. " + (e as Error).message); }
  p.hidden = true; refreshStatus();
};

const MODEL_LABEL = () => $<HTMLInputElement>("#cloud").value.trim() || DEFAULT_CLOUD_MODEL;
function showBadge(srcs: Source[], escalated: boolean, fallbackWhy: boolean) {
  const on = srcs.filter((s) => s === "on-device").length, cl = srcs.length - on;
  const kind = cl === 0 ? "on-device" : on === 0 ? "cloud" : "mixed";
  const label = kind === "on-device" ? "ON-DEVICE · Gemini Nano (Chrome)" : kind === "cloud" ? `CLOUD · ${MODEL_LABEL()}` : `MIXED · ${on} on-device, ${cl} cloud`;
  const why = escalated ? "Escalated to the cloud because the on-device result looked wrong."
    : kind !== "on-device" && fallbackWhy ? `On-device wasn't used (Chrome reports: ${devAvail}).` : kind === "on-device" ? "No data left this machine." : "";
  $("#result").innerHTML = `<span class="bigbadge ${kind}">${label}</span> <span class="muted">${why}</span>`;
  $("#badge").innerHTML = `<span class="badge ${kind === "on-device" ? "on-device" : "cloud"}">${kind === "on-device" ? "On-device" : kind === "cloud" ? "Cloud" : "Mixed"}</span>`;
}

$("#go").onclick = async () => {
  if (!bmp) return;
  const go = $<HTMLButtonElement>("#go"); go.disabled = true; msg(""); $("#badge").innerHTML = ""; $("#form").hidden = true; $("#tplpanel").hidden = true; editing = null; paint();
  $("#live").hidden = false; $("#thought").textContent = ""; $("#stream").textContent = ""; $("#log").innerHTML = ""; $("#result").innerHTML = "";
  await refreshStatus();
  let srcs: Source[] = [], li: HTMLLIElement | null = null;
  const o: Opts = {
    mode: mode(), cloudModel: MODEL_LABEL(),
    arabic: $<HTMLInputElement>("#ar").checked, thinking: $<HTMLInputElement>("#think").checked,
    onStage: (s) => {
      if (li && !li.dataset.done) li.textContent = "↪ " + li.dataset.label;
      if (s.startsWith("Escalating")) srcs = [];
      li = document.createElement("li"); li.dataset.label = s; li.textContent = "⏳ " + s + "…"; $("#log").append(li);
      $("#thought").textContent = "";
    },
    onDone: (label, source, ms) => {
      srcs.push(source);
      if (li) { li.dataset.done = "1"; li.innerHTML = `✓ ${esc(label)} <span class="badge ${source}">${source === "on-device" ? "On-device" : "Cloud"}</span> <span class="muted">${(ms / 1000).toFixed(1)}s</span>`; }
    },
    onText: (t) => ($("#stream").textContent = t.slice(-500)),
    onThought: (t) => ($("#thought").textContent = "Thinking: " + t.slice(-600)),
  };
  try {
    const sel = $<HTMLSelectElement>("#tpl").value, tpls = loadTemplates();
    let tpl: Template | null = null;
    if (sel === "auto" && tpls.length) tpl = await detect(bmp, tpls, o);
    else if (sel !== "auto" && sel !== "none") tpl = tpls.find((t) => t.id === sel) ?? null;
    const thumb = await dataUrl(await crop(bmp, undefined, 400));
    const fb = mode() === "prefer-device";
    if ($<HTMLSelectElement>("#kind").value === "transcribe") {
      const { t, escalated } = await transcribe(bmp, tpl, o);
      t.image = thumb; curT = t; cur = null; showBadge(srcs, escalated, fb);
      msg((tpl ? `Template: ${tpl.supplier}. ` : "No template used. ") + (t.rows.length ? "" : "No table rows were read: draw a table region in a template."));
      renderTranscript();
    } else {
      const { doc, escalated } = await scan(bmp, tpl, o);
      doc.image = thumb; cur = doc; curT = null; showBadge(srcs, escalated, fb);
      msg((tpl ? `Template: ${tpl.supplier}. ` : "No template used. ") + (doc.needsReview ? "Some fields need review (highlighted)." : ""));
      renderForm();
    }
  } catch (e) { msg("Scan failed: " + (e as Error).message); }
  $("#stream").textContent = ""; $("#thought").textContent = ""; go.disabled = false;
};

const isArabic = (s: string) => /[\u0600-\u06FF]/.test(s);

function renderTranscript() {
  const t = curT!; $("#form").hidden = false; $("#tplpanel").hidden = true;
  const rtl = isArabic(t.columns.join("") + t.headerFields.map((h) => h.label + h.value).join(""));
  const kv = (k: "headerFields" | "footerFields") => t[k].map((x, i) => `<div class="row"><input data-k="${k}" data-i="${i}" data-f="label" value="${esc(x.label)}" placeholder="label"><input data-k="${k}" data-i="${i}" data-f="value" value="${esc(x.value)}" placeholder="value"><button data-kd="${k}:${i}">✕</button></div>`).join("") + `<button data-ka="${k}">+ field</button>`;
  $("#form").innerHTML = `<div dir="${rtl ? "rtl" : "ltr"}"><h4>Header</h4>${kv("headerFields")}
  <h4>Table</h4><div class="tbl"><table><tr>${t.columns.map((c, i) => `<th><input data-tc="${i}" value="${esc(c)}"></th>`).join("")}<th></th></tr>
  ${t.rows.map((r, ri) => `<tr>${r.map((c, ci) => `<td><input data-r="${ri}" data-c="${ci}" value="${esc(c)}"></td>`).join("")}<td><button data-rd="${ri}">✕</button></td></tr>`).join("")}</table></div>
  <div class="row"><button id="addrow">+ Row</button></div><h4>Footer</h4>${kv("footerFields")}</div>
  <div class="row"><button id="tsave" class="pri">Save transcript</button></div>`;
  const f = $("#form");
  f.querySelectorAll<HTMLInputElement>("[data-k]").forEach((i) => (i.onchange = () => { (t as any)[i.dataset.k!][+i.dataset.i!][i.dataset.f!] = i.value; }));
  f.querySelectorAll<HTMLInputElement>("[data-tc]").forEach((i) => (i.onchange = () => { t.columns[+i.dataset.tc!] = i.value; }));
  f.querySelectorAll<HTMLInputElement>("[data-r]").forEach((i) => (i.onchange = () => { t.rows[+i.dataset.r!][+i.dataset.c!] = i.value; }));
  f.querySelectorAll<HTMLButtonElement>("[data-kd]").forEach((b) => (b.onclick = () => { const [k, i] = b.dataset.kd!.split(":"); (t as any)[k].splice(+i, 1); renderTranscript(); }));
  f.querySelectorAll<HTMLButtonElement>("[data-ka]").forEach((b) => (b.onclick = () => { (t as any)[b.dataset.ka!].push({ label: "", value: "" }); renderTranscript(); }));
  f.querySelectorAll<HTMLButtonElement>("[data-rd]").forEach((b) => (b.onclick = () => { t.rows.splice(+b.dataset.rd!, 1); renderTranscript(); }));
  $("#addrow").onclick = () => { t.rows.push(t.columns.map(() => "")); renderTranscript(); };
  $("#tsave").onclick = () => { try { saveTranscript(t); msg("Saved to Transcripts."); $("#form").hidden = true; } catch { msg("Could not save: browser storage is full."); } };
}

function renderTranscripts() {
  const db = load();
  $("#trans").innerHTML = `<div class="card"><div class="tbl"><table><tr><th>Saved</th><th>First field</th><th>Rows</th><th>Source</th><th></th></tr>
  ${db.transcripts.map((t) => `<tr><td>${new Date(t.createdAt).toLocaleString()}</td><td>${esc(t.headerFields[0]?.value ?? "")}</td><td>${t.rows.length}</td><td>${t.inferenceSource}</td>
  <td><button data-x="${t.id}">Export CSV</button> <button data-d="${t.id}">Delete</button></td></tr>`).join("") || "<tr><td>No transcripts yet.</td></tr>"}</table></div></div>`;
  $("#trans").querySelectorAll<HTMLButtonElement>("[data-x]").forEach((b) => (b.onclick = () => download("receipt.csv", transcriptRows(db.transcripts.find((t) => t.id === b.dataset.x)!))));
  $("#trans").querySelectorAll<HTMLButtonElement>("[data-d]").forEach((b) => (b.onclick = () => { deleteTranscript(b.dataset.d!); renderTranscripts(); }));
}

const HEAD: [keyof Doc, string][] = [["supplier", "Supplier"], ["invoiceNumber", "Invoice #"], ["date", "Date"], ["total", "Total"], ["previousBalance", "Prev. balance"], ["remainingBalance", "Remaining"]];
const COLS: (keyof Line)[] = ["itemCode", "itemName", "unit", "quantity", "unitPrice", "lineTotal"];
const NUM = new Set(["quantity", "unitPrice", "lineTotal", "total", "previousBalance", "remainingBalance"]);
const val = (v: string, k: string) => (NUM.has(k) ? (v === "" ? null : Number(v)) : v);

function renderForm() {
  const d = cur!; $("#form").hidden = false; $("#tplpanel").hidden = true;
  $("#form").innerHTML = `
  <div class="row">${HEAD.map(([k, l]) => `<label>${l}<br><input data-h="${k}" value="${esc(d[k])}"></label>`).join("")}
    <label>Currency<br><select data-h="currency"><option>IQD</option><option ${d.currency === "USD" ? "selected" : ""}>USD</option></select></label></div>
  <div class="tbl"><table><tr>${COLS.map((c) => `<th>${c}</th>`).join("")}<th>type</th><th></th></tr>
  ${d.lines.map((l, i) => `<tr class="${l.bad ? "bad" : ""}">${COLS.map((c) => `<td><input data-l="${i}" data-c="${c}" value="${esc(l[c])}"></td>`).join("")}
  <td><select data-l="${i}" data-c="lineType"><option>sale</option><option ${l.lineType === "return" ? "selected" : ""}>return</option></select></td>
  <td><button data-del="${i}">✕</button></td></tr>`).join("")}</table></div>
  <div class="row"><button id="add">+ Row</button><button id="save" class="pri">Save</button></div>`;
  const f = $("#form");
  f.querySelectorAll<HTMLInputElement>("[data-h]").forEach((i) => (i.onchange = () => { (d as any)[i.dataset.h!] = val(i.value, i.dataset.h!); d.needsReview = validate(d); renderForm(); }));
  f.querySelectorAll<HTMLInputElement>("[data-l]").forEach((i) => (i.onchange = () => { (d.lines[+i.dataset.l!] as any)[i.dataset.c!] = val(i.value, i.dataset.c!); d.needsReview = validate(d); renderForm(); }));
  f.querySelectorAll<HTMLButtonElement>("[data-del]").forEach((b) => (b.onclick = () => { d.lines.splice(+b.dataset.del!, 1); d.needsReview = validate(d); renderForm(); }));
  $("#add").onclick = () => { d.lines.push({ itemCode: "", itemName: "", unit: "", quantity: null, unitPrice: null, lineTotal: null, lineType: "sale" }); d.needsReview = validate(d); renderForm(); };
  $("#save").onclick = () => { d.needsReview = validate(d); try { saveDoc(d); msg("Saved."); $("#form").hidden = true; } catch { msg("Could not save: browser storage is full."); } };
}

function spark(ys: number[]) {
  const [lo, hi] = [Math.min(...ys), Math.max(...ys)], w = 120, h = 30;
  const pts = ys.map((y, i) => `${ys.length < 2 ? w / 2 : (i * w) / (ys.length - 1)},${hi === lo ? h / 2 : h - ((y - lo) / (hi - lo)) * h}`).join(" ");
  return `<svg width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`;
}

function renderItems() {
  const db = load();
  const rows = db.products.map((p) => {
    const pr = db.prices.filter((x) => x.productId === p.id).sort((a, b) => a.date.localeCompare(b.date));
    const c = change(pr), last = pr[pr.length - 1];
    const alert = c == null ? "" : `<span class="${c > 0 ? "up" : "down"}">${c > 0 ? "▲" : "▼"} ${Math.abs(c).toFixed(1)}%${c >= 5 ? " ⚠ price increase" : ""}</span>`;
    return `<tr><td>${p.canonicalName}</td><td>${last?.supplier ?? ""}</td><td>${last?.unitPrice ?? ""} ${last?.currency ?? ""}</td><td>${spark(pr.map((x) => x.unitPrice))}</td><td>${alert}</td></tr>`;
  });
  $("#items").innerHTML = `<div class="card"><div class="row"><button id="xp">Export price history CSV</button></div><div class="tbl"><table><tr><th>Item</th><th>Supplier</th><th>Last price</th><th>History</th><th>Change</th></tr>${rows.join("") || "<tr><td>No items yet. Scan and save an invoice.</td></tr>"}</table></div></div>`;
  $("#xp").onclick = () => download("price-history.csv", [["product", "supplier", "date", "unitPrice", "currency"],
    ...db.prices.map((x) => [db.products.find((p) => p.id === x.productId)?.canonicalName, x.supplier, x.date, x.unitPrice, x.currency])]);
}

function renderDocs() {
  const db = load();
  $("#docs").innerHTML = `<div class="card"><div class="row"><button id="xd">Export documents CSV</button></div><div class="tbl"><table><tr><th>Date</th><th>Supplier</th><th>Invoice</th><th>Total</th><th>Source</th><th>Review</th></tr>
  ${db.docs.map((d) => `<tr><td>${d.date}</td><td>${d.supplier}</td><td>${d.invoiceNumber}</td><td>${d.total ?? ""} ${d.currency}</td><td>${d.inferenceSource}</td><td>${d.needsReview ? "⚠" : "✓"}</td></tr>`).join("")}</table></div></div>`;
  $("#xd").onclick = () => download("documents.csv", [["documentId", "supplier", "docType", "invoiceNumber", "date", "currency", "total", "previousBalance", "remainingBalance", "source", "needsReview", "itemCode", "itemName", "unit", "quantity", "unitPrice", "lineTotal", "lineType"],
    ...db.docs.flatMap((d) => (d.lines.length ? d.lines : [null]).map((l) => [d.id, d.supplier, d.docType, d.invoiceNumber, d.date, d.currency, d.total, d.previousBalance, d.remainingBalance, d.inferenceSource, d.needsReview, l?.itemCode, l?.itemName, l?.unit, l?.quantity, l?.unitPrice, l?.lineTotal, l?.lineType]))]);
}
}
