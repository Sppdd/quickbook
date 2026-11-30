// Check screen: invoice photo beside an editable table. Rows that fail the math are amber; Approve saves
// the corrected invoice next to the raw model output.
import { invoiceRows } from "../csv";
import { approve, deleteScan, findDuplicate, getImage, requeue, unapprove, watchScan, watchScans } from "../room";
import type { Doc, Invoice, Line, Scan, Stage } from "../types";
import { lineBad, validate } from "../validate";
import { $, $$, chip, esc, num, secs, srcBadge, thumbStrip, toast, totalMs } from "../ui";
import { live } from "../worker";

type Tab = "table" | "checks" | "json" | "csv";
const COLS: [keyof Line, string, boolean][] = [["itemCode", "Code", false], ["itemName", "Item", false], ["unit", "Unit", false], ["quantity", "Qty", true], ["unitPrice", "Unit price", true], ["lineTotal", "Line total", true]];
const HEAD: [keyof Doc, string, boolean][] = [["supplier", "Supplier", false], ["invoiceNumber", "Invoice #", false], ["date", "Date", false], ["total", "Total", true], ["previousBalance", "Prev. balance", true], ["remainingBalance", "Remaining", true]];
// Accept Eastern Arabic digits and separators typed by the user; store plain Western numbers.
const toNum = (v: string) => { const s = v.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[,،\s]/g, "").replace("٫", "."); return s === "" || isNaN(+s) ? null : +s; };

export function mountCheck(root: HTMLElement, id?: string) {
  let dup: Invoice | undefined, dupFor = "";
  let scans: Scan[] = [], s: Scan | undefined, d: Doc | null = null, img = "", tab: Tab = "table", zoom = 100, rot = 0, lens = false, dirty = false;
  const undo: { i: number; c: string; before: unknown }[] = [];
  const offs: (() => void)[] = [];

  root.innerHTML = `<section class="check">
    <div class="ctx card"><div class="ctxrow"><div class="meta" id="meta"></div>
      <div class="actions"><button class="btn ghost" id="prev" title="Previous invoice">‹</button><button class="btn ghost" id="next" title="Next invoice">›</button>
      <button class="btn ghost" id="rerun" title="Read this photo again in the cloud">Re-read in cloud</button><button class="btn ghost" id="del" title="Delete this scan">Delete</button>
      <button class="btn pri" id="approve" title="Ctrl+Enter">Approve</button></div></div>
      <div class="stats" id="stats"></div></div>
    <div class="work">
      <section class="photo card">
        <div class="tools">
          <div class="grp"><button class="btn ghost" id="zo" aria-label="Zoom out">−</button><span id="zl" class="mono">100%</span><button class="btn ghost" id="zi" aria-label="Zoom in">+</button><button class="btn ghost" id="fit">Fit width</button></div>
          <div class="grp"><button class="btn ghost" id="rot" title="Rotate 90°">⟳</button><button class="btn ghost" id="mag" aria-pressed="false" title="Magnifier">🔍</button></div>
        </div>
        <div class="viewport" id="vp"><img id="ph" alt="Invoice photo"><div id="lens" class="lens" hidden></div></div>
      </section>
      <section class="data card">
        <div class="tabbar" role="tablist">${(["table", "checks", "json", "csv"] as Tab[]).map((t) => `<button role="tab" data-tab="${t}">${{ table: "Table", checks: "Checks", json: "JSON", csv: "CSV" }[t]}</button>`).join("")}</div>
        <div class="vbar" id="vbar"></div>
        <div id="pane" class="pane"></div>
      </section>
    </div>
    <div class="card"><div id="strip"></div></div>
    <div class="mbar"><button class="btn" id="m-prev" aria-label="Previous invoice">‹</button><button class="btn" id="m-next" aria-label="Next invoice">›</button>
      <button class="btn" id="m-bad">Next flagged</button><button class="btn pri" id="m-approve">Approve</button></div>
    <section class="drawer card"><div class="cardhead"><h2>Pipeline</h2><span class="muted">where each step ran and how long it took</span></div><div id="stages" class="stages"></div></section>
  </section>`;

  // ---------- data
  const pickDefault = () => scans.find((x) => x.status === "needs_review") ?? scans.find((x) => x.status === "ready") ?? scans[0];
  offs.push(watchScans((list) => {
    scans = list;
    if (!id && list.length) { const p = pickDefault(); if (p) return void (location.hash = `#/check/${p.id}`); }
    $("#strip").innerHTML = thumbStrip(scans, id);
    if (!id) renderEmpty();
  }));
  if (id) {
    offs.push(watchScan(id, (x) => {
      const was = s?.status; s = x;
      if (!x) return renderEmpty("This scan was deleted.");
      // Keep the user's unsaved edits; reload the doc only when a new read arrives.
      if (!d || !dirty || (was !== x.status && x.status !== "approved")) { d = x.doc ? structuredClone(x.doc) : null; dirty = false; undo.length = 0; }
      render();
    }));
    getImage(id).then((u) => { img = u ?? ""; setPhoto(); });
  }
  const prevLive = live.on;
  live.on = () => { prevLive(); if (live.cur?.id === id && !d) renderPane(); };

  function renderEmpty(msg = "Nothing to check yet. Scan an invoice first.") {
    $("#meta").innerHTML = `<span class="docname">Check</span>`;
    $("#pane").innerHTML = `<div class="empty"><p>${esc(msg)}</p><a class="btn pri" href="#/scan">Go to Scan</a></div>`;
    $("#stats").innerHTML = ""; $("#vbar").innerHTML = ""; $("#stages").innerHTML = "";
  }

  // ---------- photo
  const ph = $<HTMLImageElement>("#ph"), vp = $("#vp"), lensEl = $("#lens");
  function setPhoto() {
    if (!img) return;
    if (!rot) ph.src = img;
    else {
      const i = new Image();
      i.onload = () => {
        const c = document.createElement("canvas"), q = rot % 180 !== 0;
        c.width = q ? i.height : i.width; c.height = q ? i.width : i.height;
        const x = c.getContext("2d")!; x.translate(c.width / 2, c.height / 2); x.rotate((rot * Math.PI) / 180); x.drawImage(i, -i.width / 2, -i.height / 2);
        ph.src = c.toDataURL("image/jpeg", 0.9);
      };
      i.src = img;
    }
    applyZoom();
  }
  // Zoom sets the real width so the pane scrolls and pans; it is not a CSS scale.
  const applyZoom = () => { ph.style.width = zoom + "%"; $("#zl").textContent = zoom + "%"; };
  $("#zi").onclick = () => { zoom = Math.min(160, zoom + 10); applyZoom(); };
  $("#zo").onclick = () => { zoom = Math.max(70, zoom - 10); applyZoom(); };
  $("#fit").onclick = () => { zoom = 100; applyZoom(); vp.scrollTo(0, 0); };
  $("#rot").onclick = () => { rot = (rot + 90) % 360; setPhoto(); };
  $("#mag").onclick = () => { lens = !lens; $("#mag").setAttribute("aria-pressed", String(lens)); lensEl.hidden = true; vp.classList.toggle("magon", lens); };
  let drag: { x: number; y: number; l: number; t: number } | null = null;
  vp.onpointerdown = (e) => { if (lens) return; drag = { x: e.clientX, y: e.clientY, l: vp.scrollLeft, t: vp.scrollTop }; vp.setPointerCapture(e.pointerId); };
  vp.onpointerup = () => (drag = null);
  vp.onpointermove = (e) => {
    if (drag) { vp.scrollLeft = drag.l - (e.clientX - drag.x); vp.scrollTop = drag.t - (e.clientY - drag.y); return; }
    if (!lens || !ph.src) return;
    const b = ph.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top, Z = 2.5, R = 80;
    if (x < 0 || y < 0 || x > b.width || y > b.height) { lensEl.hidden = true; return; }
    const v = vp.getBoundingClientRect();
    Object.assign(lensEl.style, {
      left: e.clientX - v.left + vp.scrollLeft - R + "px", top: e.clientY - v.top + vp.scrollTop - R + "px",
      backgroundImage: `url("${ph.src}")`, backgroundSize: `${b.width * Z}px ${b.height * Z}px`, backgroundPosition: `${-x * Z + R}px ${-y * Z + R}px`,
    });
    lensEl.hidden = false;
  };
  vp.onpointerleave = () => (lensEl.hidden = true);

  // ---------- header + stats + drawer
  function render() {
    if (!s) return;
    const sum = d ? counts(d) : { verified: 0, flagged: 0 };
    const pill = s.status === "approved" ? chip("approved") : s.escalated && s.status !== "error" ? `<span class="chip busy">Escalated to cloud</span>` : s.source === "on-device" && s.status === "ready" ? `<span class="chip ok">Read on-device</span>` : chip(s.status);
    $("#meta").innerHTML = `<span class="docname">${esc(d?.invoiceNumber || "No number")} · ${esc(d?.supplier || "Unknown supplier")}</span>${pill}${srcBadge(s.source, s.escalated)}
      ${s.warn ? `<span class="chip warn" title="Photo quality">${esc(s.warn)}</span>` : ""}${s.error ? `<span class="err">${esc(s.error)}</span>` : ""}<span id="dupnote">${dupHtml()}</span>`;
    checkDup();
    $("#stats").innerHTML = `<span><b class="mono ok">${sum.verified}</b> rows verified</span><span><b class="mono ${sum.flagged ? "warn" : ""}">${sum.flagged}</b> flagged</span>
      <span>Source <b>${s.source === "on-device" ? "on-device (Gemini Nano)" : s.source ? "cloud" : "—"}</b></span><span><b class="mono">${secs(totalMs(s))}</b> taken</span>`;
    $<HTMLButtonElement>("#approve").textContent = s.status === "approved" ? (dirty ? "Save changes" : "Approved ✓") : "Approve";
    $<HTMLButtonElement>("#approve").disabled = !d || (s.status === "approved" && !dirty);
    syncBar();
    renderStages(s);
    renderPane();
  }

  function renderStages(s: Scan) {
    const st = s.stages ?? [], re = st.filter((x) => x.name.startsWith("Re-read")), first = st.filter((x) => !x.name.startsWith("Re-read") && x.name !== "Math check");
    const math = st.find((x) => x.name === "Math check");
    const firstSrc = first.every((x) => x.source === "on-device") ? "on-device" : "cloud";
    const cards: { name: string; ms: number; note: string; cls: string; src?: Stage["source"] }[] = [
      { name: "Prepare image", ms: s.prepMs ?? 0, note: s.warn || "1600 px, contrast", cls: s.warn ? "warn" : "ok" },
      { name: firstSrc === "on-device" ? "Read on-device" : "Read in cloud", ms: first.reduce((a, x) => a + x.ms, 0), note: `${first.length} call${first.length === 1 ? "" : "s"}`, cls: first.length ? "ok" : "", src: first.length ? firstSrc : undefined },
      { name: "Math check", ms: 0, note: !math ? "—" : math.ok ? "passed" : "failed → escalate", cls: !math ? "" : math.ok ? "ok" : "warn" },
    ];
    if (re.length) cards.push({ name: "Re-read in cloud", ms: re.reduce((a, x) => a + x.ms, 0), note: `${re.length} call${re.length === 1 ? "" : "s"} · stronger model`, cls: "ok", src: "cloud" });
    const max = Math.max(1, ...cards.map((c) => c.ms));
    $("#stages").innerHTML = cards.map((c, i) => `<div class="stage"><div class="sh"><span>${i + 1}. ${c.name}</span><span class="mono">${c.ms ? secs(c.ms) : ""}</span></div>
      <div class="bar"><i style="width:${(c.ms / max) * 100}%"></i></div><div class="sh muted"><span>${esc(c.note)}</span>${c.src ? srcBadge(c.src) : `<span class="${c.cls}">${c.cls === "ok" ? "✓" : c.cls === "warn" ? "!" : ""}</span>`}</div></div>`).join("");
  }

  // ---------- right pane
  $$<HTMLButtonElement>("[data-tab]", root).forEach((b) => (b.onclick = () => { tab = b.dataset.tab as Tab; renderPane(); }));
  function renderPane() {
    $$<HTMLButtonElement>("[data-tab]", root).forEach((b) => b.setAttribute("aria-selected", String(b.dataset.tab === tab)));
    const pane = $("#pane");
    if (!d) {
      const l = live.cur?.id === id ? live.cur : null;
      pane.innerHTML = s?.status === "error" ? `<div class="empty"><p class="err">${esc(s.error)}</p><button class="btn pri" id="retry">Try again</button></div>`
        : `<div class="empty"><span class="spin"></span><p>${l ? esc(l.stage) : s?.status === "queued" ? "Waiting for the reader…" : "Reading…"}</p>${l?.text ? `<pre class="stream">${esc(l.text.slice(-300))}</pre>` : ""}</div>`;
      document.getElementById("retry")?.addEventListener("click", () => requeue(id!, false));
      $("#vbar").innerHTML = ""; return;
    }
    const c = counts(d);
    $("#vbar").innerHTML = `<i class="dot ${c.flagged ? "warn" : "ok"}"></i><span>${c.verified} of ${d.lines.length} rows verified${totalOk(d) ? "" : " · total doesn't match"}</span>
      <span class="sp"></span><button class="btn ghost" id="undo" ${undo.length ? "" : "disabled"}>Undo</button><button class="btn ghost" id="nextbad" ${c.flagged ? "" : "disabled"}>Next flagged ↵</button>`;
    $("#undo").onclick = doUndo; $("#nextbad").onclick = () => nextFlagged();
    if (tab === "table") renderTable(pane, d);
    else if (tab === "checks") pane.innerHTML = `<ul class="checks">${dupLine()}${problems(d).map((p) => `<li class="${p.ok ? "ok" : "warn"}">${p.ok ? "✓" : "!"} ${esc(p.text)}</li>`).join("")}</ul>`;
    else if (tab === "json") {
      pane.innerHTML = `<div class="row"><button class="btn ghost" id="copy">Copy corrected JSON</button></div><h3>Corrected</h3><pre class="code">${esc(JSON.stringify(clean(d), null, 2))}</pre><h3>Raw model output</h3><pre class="code">${esc(prettyRaw())}</pre>`;
      $("#copy").onclick = () => navigator.clipboard.writeText(JSON.stringify(clean(d!), null, 2)).then(() => toast("Copied", "ok"));
    } else {
      const rows = invoiceRows([d]);
      pane.innerHTML = `<div class="tbl"><table class="csv"><tr>${rows[0].map((h) => `<th>${esc(h)}</th>`).join("")}</tr>${rows.slice(1).map((r) => `<tr>${r.map((v) => `<td>${esc(v)}</td>`).join("")}</tr>`).join("")}</table></div>`;
    }
  }
  // Look up a duplicate whenever supplier/number change; shown in the header and the Checks tab.
  function checkDup() {
    if (!d || !s) return;
    const key = `${d.supplier}|${d.invoiceNumber}`; if (key === dupFor) return; dupFor = key;
    findDuplicate(s.id, d.supplier, d.invoiceNumber).then((x) => { if (key !== dupFor) return; dup = x; const el = document.getElementById("dupnote"); if (el) el.innerHTML = dupHtml(); if (tab === "checks") renderPane(); });
  }
  const dupHtml = () => dup ? `<a class="chip warn" href="#/check/${esc(dup.scanId)}">Possible duplicate of an approved invoice (${esc(dup.date)})</a>` : "";
  const dupLine = () => dup ? `<li class="warn">! Same supplier and invoice number as an invoice approved on ${esc(new Date(dup.approvedAt).toLocaleDateString())}. <a href="#/check/${esc(dup.scanId)}">Open it</a></li>` : "";
  const prettyRaw = () => { try { return JSON.stringify(JSON.parse(s?.raw || "{}"), null, 2); } catch { return s?.raw ?? ""; } };
  const clean = (d: Doc) => ({ ...d, lines: d.lines.map(({ bad, ...l }) => l), image: undefined });

  function renderTable(pane: HTMLElement, d: Doc) {
    const phone = matchMedia("(max-width: 900px)").matches;
    pane.innerHTML = `<details class="hdet" ${phone ? "" : "open"}><summary><span>${esc(d.invoiceNumber || "No number")} · ${esc(d.supplier || "Supplier?")} · <bdi dir="ltr">${esc(d.date || "Date?")}</bdi> · <b class="mono">${num(d.total)}</b> ${esc(d.currency)}</span><span class="muted">Edit header</span></summary><div class="hfields">${HEAD.map(([k, l, n]) => `<label>${l}<input data-h="${k}" ${n ? 'inputmode="decimal" class="mono"' : ""} value="${esc(n ? (d[k] ?? "") : d[k])}"></label>`).join("")}
      <label>Currency<select data-h="currency"><option>IQD</option><option ${d.currency === "USD" ? "selected" : ""}>USD</option></select></label>
      <label>Type<select data-h="docType">${["purchase", "return", "statement"].map((t) => `<option ${d.docType === t ? "selected" : ""}>${t}</option>`).join("")}</select></label></div></details>
      <div class="tbl"><table class="grid"><thead><tr><th>#</th>${COLS.map(([, l]) => `<th>${l}</th>`).join("")}<th>Kind</th><th></th></tr></thead><tbody>
      ${d.lines.map((ln, i) => `<tr data-row="${i}" class="${ln.bad ? "bad" : "good"}"><td class="mono muted">${i + 1}</td>
        ${COLS.map(([k, l, n]) => `<td data-label="${l}" data-k="${k}"><input data-i="${i}" data-c="${k}" ${n ? 'inputmode="decimal" class="mono"' : ""} value="${esc(ln[k])}" aria-label="Row ${i + 1} ${k}"></td>`).join("")}
        <td data-label="Kind" data-k="lineType"><select data-i="${i}" data-c="lineType"><option value="sale">sale</option><option value="return" ${ln.lineType === "return" ? "selected" : ""}>return</option></select></td>
        <td data-k="del"><button class="btn ghost x" data-del="${i}" aria-label="Delete row ${i + 1}">✕</button></td></tr>
        <tr class="hint" data-hint="${i}"><td></td><td colspan="${COLS.length + 2}" class="muted mono" dir="ltr">${hint(ln)}</td></tr>`).join("")}
      </tbody></table></div><button class="btn ghost" id="addrow">+ Row</button>`;

    $$<HTMLInputElement | HTMLSelectElement>("[data-h]", pane).forEach((el) => (el.oninput = el.onchange = () => {
      const k = el.dataset.h as keyof Doc, n = HEAD.find((h) => h[0] === k)?.[2];
      edit(-1, k, n ? toNum(el.value) : el.value);
    }));
    $$<HTMLInputElement | HTMLSelectElement>("[data-i]", pane).forEach((el) => (el.oninput = el.onchange = () => {
      const k = el.dataset.c as keyof Line, n = COLS.find((c) => c[0] === k)?.[2];
      edit(+el.dataset.i!, k, n ? toNum(el.value) : el.value);
    }));
    $$<HTMLButtonElement>("[data-del]", pane).forEach((b) => (b.onclick = () => { d.lines.splice(+b.dataset.del!, 1); dirty = true; undo.length = 0; render(); }));
    $("#addrow").onclick = () => { d.lines.push({ itemCode: "", itemName: "", unit: "", quantity: null, unitPrice: null, lineTotal: null, lineType: "sale" }); dirty = true; render(); };
  }
  const hint = (l: Line) => l.quantity != null && l.unitPrice != null ? `${num(l.quantity)} × ${num(l.unitPrice)} = ${num(l.quantity * l.unitPrice)}${l.lineTotal != null && lineBad(l) ? `  ≠ ${num(l.lineTotal)}` : ""}` : "";

  /** Apply one edit, keep focus, and re-run the checks live (no full re-render). */
  function edit(i: number, k: string, v: unknown) {
    if (!d) return;
    const target: any = i < 0 ? d : d.lines[i];
    undo.push({ i, c: k, before: target[k] }); target[k] = v; dirty = true;
    validate(d);
    if (i < 0) checkDup();
    d.lines.forEach((l, j) => {
      const tr = root.querySelector(`tr[data-row="${j}"]`); tr?.classList.toggle("bad", !!l.bad); tr?.classList.toggle("good", !l.bad);
      const h = root.querySelector(`[data-hint="${j}"] td:last-child`); if (h) h.textContent = hint(l);
    });
    refreshCounts();
  }
  function syncBar() {
    const a = $<HTMLButtonElement>("#approve"), m = $<HTMLButtonElement>("#m-approve");
    m.textContent = a.textContent; m.disabled = a.disabled;
    const c = d ? counts(d).flagged : 0, b = $<HTMLButtonElement>("#m-bad");
    b.disabled = !c; b.textContent = c ? `Next flagged (${c})` : "No flags";
  }
  function refreshCounts() {
    if (!d || !s) return;
    const c = counts(d);
    const vb = $("#vbar span"); if (vb) vb.textContent = `${c.verified} of ${d.lines.length} rows verified${totalOk(d) ? "" : " · total doesn't match"}`;
    $("#vbar .dot").className = "dot " + (c.flagged ? "warn" : "ok");
    $<HTMLButtonElement>("#undo").disabled = !undo.length; $<HTMLButtonElement>("#nextbad").disabled = !c.flagged;
    $("#stats").querySelector("b")!.textContent = String(c.verified);
    $("#stats").querySelectorAll("b")[1].textContent = String(c.flagged);
    $<HTMLButtonElement>("#approve").disabled = false; if (s.status === "approved") $("#approve").textContent = "Save changes";
    syncBar();
  }
  function doUndo() {
    const u = undo.pop(); if (!u || !d) return;
    (u.i < 0 ? (d as any) : (d.lines[u.i] as any))[u.c] = u.before;
    validate(d); renderPane(); refreshCounts();
  }
  function nextFlagged() {
    if (!d) return;
    const cur = Number((document.activeElement as HTMLElement)?.dataset?.i ?? -1);
    const bad = d.lines.map((l, i) => (l.bad ? i : -1)).filter((i) => i >= 0);
    const n = bad.find((i) => i > cur) ?? bad[0];
    if (n == null) return;
    if (tab !== "table") { tab = "table"; renderPane(); }
    const l = d.lines[n], field = !l.itemName ? "itemName" : l.quantity == null ? "quantity" : l.unitPrice == null ? "unitPrice" : "lineTotal";
    const el = root.querySelector<HTMLInputElement>(`[data-i="${n}"][data-c="${field}"]`);
    el?.focus(); el?.select(); el?.closest("tr")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // ---------- actions
  async function doApprove() {
    if (!s || !d) return;
    validate(d);
    const c = counts(d);
    const other = await findDuplicate(s.id, d.supplier, d.invoiceNumber);
    if (other && !confirm(`Invoice ${d.invoiceNumber} from ${d.supplier} was already approved on ${new Date(other.approvedAt).toLocaleDateString()} (dated ${other.date}). Approve it again?`)) return;
    if (c.flagged && !confirm(`${c.flagged} row(s) still fail the math check. Approve anyway?`)) return;
    const inv: Invoice = { ...(clean(d) as Doc), id: s.id, scanId: s.id, raw: s.raw ?? "", verifiedRows: c.verified, flaggedRows: c.flagged, escalated: !!s.escalated, approvedAt: Date.now() };
    try {
      await approve(s, inv); dirty = false; render(); toast("Approved and saved", "ok");
      const next = scans.find((x) => x.id !== s!.id && (x.status === "needs_review" || x.status === "ready"));
      if (next) location.hash = `#/check/${next.id}`;
    } catch (e) { toast("Could not save: " + (e as Error).message, "err"); }
  }
  $("#approve").onclick = doApprove;
  $("#rerun").onclick = async () => {
    if (!s || !confirm("Read this photo again in the cloud? Your edits here will be replaced.")) return;
    if (s.status === "approved") await unapprove(s.id);
    d = null; dirty = false; await requeue(s.id, true);
  };
  $("#del").onclick = async () => { if (s && confirm("Delete this scan and its invoice?")) { await deleteScan(s.id); location.hash = "#/check"; } };
  const nav = (k: number) => { const i = scans.findIndex((x) => x.id === id); const t = scans[i + k]; if (t) location.hash = `#/check/${t.id}`; };
  $("#prev").onclick = () => nav(-1); $("#next").onclick = () => nav(1);
  $("#m-prev").onclick = () => nav(-1); $("#m-next").onclick = () => nav(1);
  $("#m-approve").onclick = doApprove; $("#m-bad").onclick = () => nextFlagged();

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doApprove(); }
    else if (e.key === "Enter" && (e.target as HTMLElement).matches?.("[data-i],[data-h]")) { e.preventDefault(); nextFlagged(); }
    else if (e.key === "z" && (e.ctrlKey || e.metaKey) && !(e.target as HTMLElement).matches?.("input,select")) { e.preventDefault(); doUndo(); }
  };
  addEventListener("keydown", onKey);
  const warnLeave = (e: BeforeUnloadEvent) => { if (dirty) e.preventDefault(); };
  addEventListener("beforeunload", warnLeave);

  return () => { offs.forEach((f) => f()); removeEventListener("keydown", onKey); removeEventListener("beforeunload", warnLeave); live.on = prevLive; };
}

function counts(d: Doc) { validate(d); const flagged = d.lines.filter((l) => l.bad).length; return { verified: d.lines.length - flagged, flagged }; }
function totalOk(d: Doc) {
  if (d.total == null || !d.lines.length) return false;
  const signed = d.lines.reduce((s, l) => s + (l.lineType === "return" ? -1 : 1) * Math.abs(l.lineTotal ?? 0), 0), abs = d.lines.reduce((s, l) => s + Math.abs(l.lineTotal ?? 0), 0);
  const ok = (a: number) => Math.abs(a - d.total!) <= Math.max(0.01, Math.abs(d.total!) * 0.001);
  return ok(signed) || ok(abs);
}
function problems(d: Doc): { ok: boolean; text: string }[] {
  const out: { ok: boolean; text: string }[] = [
    { ok: !!d.supplier, text: d.supplier ? `Supplier: ${d.supplier}` : "Supplier is empty" },
    { ok: !!d.date, text: d.date ? `Date: ${d.date}` : "Date is empty" },
    { ok: totalOk(d), text: `Lines add up to ${num(d.lines.reduce((s, l) => s + (l.lineType === "return" ? -1 : 1) * Math.abs(l.lineTotal ?? 0), 0))}; invoice total is ${d.total == null ? "missing" : num(d.total)}` },
  ];
  d.lines.forEach((l, i) => {
    if (!l.bad) return;
    out.push({ ok: false, text: !l.itemName ? `Row ${i + 1}: item name is empty` : l.quantity == null || l.unitPrice == null || l.lineTotal == null ? `Row ${i + 1}: a number is missing` : `Row ${i + 1}: ${num(l.quantity)} × ${num(l.unitPrice)} = ${num(l.quantity * l.unitPrice)}, printed ${num(l.lineTotal)}` });
  });
  return out;
}
