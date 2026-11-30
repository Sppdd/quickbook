// Check screen: invoice photo beside an editable table. Rows that fail the math are amber; Approve saves
// the corrected invoice next to the raw model output.
import { invoiceRows } from "../csv";
import { approve, deleteScan, findDuplicate, getImage, patchScan, requeue, role, unapprove, watchScan, watchScans } from "../room";
import { deriveDoc, FIELDS, type Field, type Plan } from "../structure";
import { syncInvoice } from "../docs";
import type { Doc, Invoice, Line, Scan, Stage, Transcript } from "../types";
import { lineBad, validate } from "../validate";
import { $, $$, chip, esc, num, secs, srcBadge, thumbStrip, toast, totalMs } from "../ui";
import { live } from "../worker";

type Tab = "table" | "raw" | "checks" | "json" | "csv";
const TAB_LABEL: Record<Tab, string> = { raw: "As printed", table: "Table", checks: "Checks", json: "JSON", csv: "CSV" };
const FIELD_LABEL: Record<Field, string> = { itemCode: "Code", itemName: "Item", unit: "Unit", quantity: "Qty", unitPrice: "Unit price", lineTotal: "Line total" };
const REASONS = ["Blurry or too dark", "Part of the page is cut off", "Not an invoice", "Other"];
const COLS: [keyof Line, string, boolean][] = [["itemCode", "Code", false], ["itemName", "Item", false], ["unit", "Unit", false], ["quantity", "Qty", true], ["unitPrice", "Unit price", true], ["lineTotal", "Line total", true]];
const HEAD: [keyof Doc, string, boolean][] = [["supplier", "Supplier", false], ["invoiceNumber", "Invoice #", false], ["date", "Date", false], ["total", "Total", true], ["previousBalance", "Prev. balance", true], ["remainingBalance", "Remaining", true]];
// Accept Eastern Arabic digits and separators typed by the user; store plain Western numbers.
const toNum = (v: string) => { const s = v.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[,،\s]/g, "").replace("٫", "."); return s === "" || isNaN(+s) ? null : +s; };

export function mountCheck(root: HTMLElement, id?: string) {
  let dup: Invoice | undefined, dupFor = "";
  let scans: Scan[] = [], s: Scan | undefined, d: Doc | null = null, img = "", tab: Tab = "raw", zoom = 100, rot = 0, lens = false, dirty = false;
  const undo: { i: number; c: string; before: unknown; raw?: boolean }[] = [];
  const offs: (() => void)[] = [];

  root.innerHTML = `<section class="check">
    <div class="ctx card"><div class="ctxrow"><div class="meta" id="meta"></div>
      <div class="actions"><button class="btn ghost" id="prev" title="Previous invoice">‹</button><button class="btn ghost" id="next" title="Next invoice">›</button>
      <button class="btn ghost" id="rerun" title="Read this photo again in the cloud">Re-read in cloud</button><button class="btn ghost danger" id="del" title="Delete this scan">Delete</button>
      <button class="btn" id="reject" title="Mark as unreadable">Reject…</button><button class="btn" id="save" title="Keep your edits without approving">Save</button>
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
        <div class="tabbar" role="tablist">${(Object.keys(TAB_LABEL) as Tab[]).map((t) => `<button role="tab" data-tab="${t}">${TAB_LABEL[t]}</button>`).join("")}</div>
        <div class="vbar" id="vbar"></div>
        <div id="pane" class="pane"></div>
      </section>
    </div>
    <div class="card"><div id="strip"></div></div>
    <div class="mbar"><details class="more up"><summary class="btn" aria-label="More actions">⋯</summary><div class="menu">
        <button class="btn ghost" id="m-prev" type="button">‹ Previous invoice</button><button class="btn ghost" id="m-next" type="button">Next invoice ›</button>
        <button class="btn ghost" id="m-rerun" type="button">Re-read in cloud</button><button class="btn ghost danger" id="m-del" type="button">Delete scan</button></div></details>
      <button class="btn" id="m-save">Save</button><button class="btn" id="m-reject">Reject</button><button class="btn pri" id="m-approve">Approve</button></div>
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
      if (!d || !dirty || (was !== x.status && !["approved", "rejected", "ready", "needs_review"].includes(x.status))) { d = x.doc ? structuredClone(x.doc) : null; dirty = false; undo.length = 0; plan = undefined; rt = undefined; }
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
      ${s.warn ? `<span class="chip warn" title="Photo quality">${esc(s.warn)}</span>` : ""}${s.error ? `<span class="err">${esc(s.error)}</span>` : ""}${s.status === "rejected" ? `<span class="err">Rejected: ${esc(s.rejectReason ?? "")}${role === "phone" ? ` · <a href="#/scan">take a new photo</a>` : ""}</span>` : ""}<span id="dupnote">${dupHtml()}</span>`;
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
    const copy = first.filter((x) => !x.name.startsWith("Map columns")), map = first.filter((x) => x.name.startsWith("Map columns"));
    const src = (xs: Stage[]) => (xs.length ? (xs.every((x) => x.source === "on-device") ? "on-device" : "cloud") : undefined) as Stage["source"];
    const sum = (xs: Stage[]) => xs.reduce((a, x) => a + x.ms, 0);
    const cards: { name: string; ms: number; note: string; cls: string; src?: Stage["source"] }[] = [
      { name: "Prepare image", ms: s.prepMs ?? 0, note: s.warn || "1600 px, contrast", cls: s.warn ? "warn" : "ok" },
      { name: "Copy as printed", ms: sum(copy), note: `${copy.length} image call${copy.length === 1 ? "" : "s"} · ${rawOf(s)?.rows.length ?? 0} rows`, cls: copy.length ? "ok" : "", src: src(copy) },
      { name: "Map & fix names", ms: sum(map), note: map.some((x) => x.name.includes("guessed")) ? "model failed · header guess" : "text only · no numbers", cls: map.length ? "ok" : "", src: src(map) },
      { name: "Math check", ms: 0, note: !math ? "—" : math.ok ? "passed" : "failed → escalate", cls: !math ? "" : math.ok ? "ok" : "warn" },
    ];
    if (re.length) cards.push({ name: "Re-read in cloud", ms: sum(re), note: `${re.length} call${re.length === 1 ? "" : "s"} · stronger model`, cls: "ok", src: "cloud" });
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
    else if (tab === "raw") { if (rawOf(s)) renderRaw(pane, d); else { tab = "table"; renderPane(); } }
    else if (tab === "checks") renderChecks(pane, d);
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
  // Checks in item order; a clear "done" screen when nothing is left to fix.
  function renderChecks(pane: HTMLElement, d: Doc) {
    const list = problems(d), open = list.filter((p) => !p.ok).length + (dup ? 1 : 0);
    const items = `<ul class="checks">${dupLine()}${list.map((p) => `<li class="${p.ok ? "ok" : "warn"}${p.row != null ? " clickable" : ""}" ${p.row != null ? `data-go="${p.row}" tabindex="0" role="button"` : ""}><span class="ck">${p.ok ? "✓" : "!"}</span><span>${esc(p.text)}${p.note ? `<small>${esc(p.note)}</small>` : ""}</span></li>`).join("")}</ul>`;
    const total = d.total == null ? "" : ` · total ${num(d.total)} ${esc(d.currency)} matches`;
    pane.innerHTML = open ? `<p class="muted">${open} thing${open > 1 ? "s" : ""} to fix. Click a row to jump to it.</p>${items}`
      : `<div class="done"><div class="bigcheck" aria-hidden="true">✓</div><h2>All checks passed</h2><p class="muted">${d.lines.length} rows verified${total}</p>
        ${s?.status === "approved" && !dirty ? `<span class="chip ok">Approved</span>` : `<button class="btn pri big" id="doneApprove" type="button">Approve invoice</button>`}
        <details class="dmore"><summary class="muted">Show every check</summary>${items}</details></div>`;
    document.getElementById("doneApprove")?.addEventListener("click", doApprove);
    pane.querySelectorAll<HTMLElement>("[data-go]").forEach((el) => {
      const go = () => focusRow(+el.dataset.go!);
      el.onclick = go; el.onkeydown = (e) => { if (e.key === "Enter") go(); };
    });
  }
  function focusRow(n: number) {
    if (!d) return;
    const l = d.lines[n], field = !l.itemName ? "itemName" : l.quantity == null ? "quantity" : l.unitPrice == null ? "unitPrice" : "lineTotal";
    const w = rawOf(s) ? work() : null;
    tab = w ? "raw" : "table"; renderPane();
    const col = w ? w.p.columnMap[field as Field] : -1;
    const el = w && l.rawRow != null
      ? root.querySelector<HTMLInputElement>(`input.rc[data-r="${l.rawRow}"][data-cc="${col >= 0 ? col : 0}"]`)
      : root.querySelector<HTMLInputElement>(`[data-i="${n}"][data-c="${field}"]`);
    el?.focus(); el?.select(); el?.closest("tr")?.scrollIntoView({ block: "center", behavior: "smooth" });
  }

  // "As printed" is the source of truth: the copy of the invoice, editable cell by cell. The Table is built from it by code.
  let plan: Plan | undefined, rt: Transcript | undefined;
  const work = () => { rt ??= rawOf(s); plan ??= s?.plan ? structuredClone(s.plan) : undefined; return rt && plan ? { t: rt, p: plan } : null; };
  /** Rebuild the lines from the (edited) raw copy, keeping the header the person may have edited. */
  function rederive() {
    const w = work(); if (!w || !d) return;
    d = { ...d, lines: deriveDoc(w.t, w.p, d.inferenceSource).lines }; d.needsReview = validate(d); dirty = true;
  }
  const lineOfRow = (r: number) => d?.lines.findIndex((l) => l.rawRow === r) ?? -1;
  function paintRaw() {
    if (!d) return;
    root.querySelectorAll<HTMLElement>("tr[data-rawrow]").forEach((tr) => {
      const r = +tr.dataset.rawrow!, li = lineOfRow(r), l = li >= 0 ? d!.lines[li] : undefined;
      tr.classList.toggle("bad", !!l?.bad); tr.classList.toggle("skipped", !l);
      const h = root.querySelector(`[data-rhint="${r}"] td:last-child`);
      if (h) h.textContent = l ? `${hint(l)}${l.filled?.length ? `  · ${l.filled.map((f) => FIELD_LABEL[f as Field] ?? f).join(", ")} filled in` : ""}${l.rawName ? `  · name → ${l.itemName}` : ""}` : "not an item row";
    });
  }
  function renderRaw(pane: HTMLElement, cur: Doc) {
    const w = work(); if (!w) return;
    const { t, p } = w, fieldOf = (c: number) => FIELDS.find((f) => p.columnMap[f] === c) ?? "";
    const rtl = /[\u0600-\u06FF]/.test(t.columns.join("") + t.rows.flat().join(""));
    const numCol = (c: number) => ["quantity", "unitPrice", "lineTotal"].includes(fieldOf(c));
    pane.innerHTML = `${headerBlock(cur, false)}
      <p class="muted">The invoice exactly as copied from the photo. Fix any cell here; the table, checks and totals follow. The dropdowns say which column is which.</p>
      <div class="tbl" dir="${rtl ? "rtl" : "ltr"}"><table class="raw"><thead><tr><th title="Item row">✓</th>${t.columns.map((c, i) => `<th><select data-col="${i}" aria-label="Column ${i + 1} is">${["", ...FIELDS].map((f) => `<option value="${f}" ${fieldOf(i) === f ? "selected" : ""}>${f ? FIELD_LABEL[f as Field] : "— not used"}</option>`).join("")}</select><div class="ph">${esc(c)}</div></th>`).join("")}</tr></thead>
      <tbody>${t.rows.map((r, i) => `<tr data-rawrow="${i}"><td><label class="inc" title="Item row"><input type="checkbox" data-inc="${i}" ${p.skipRows.includes(i) ? "" : "checked"} aria-label="Row ${i + 1} is an item"></label></td>${r.map((c, j) => `<td><input class="rc${numCol(j) ? " mono" : ""}" data-r="${i}" data-cc="${j}" value="${esc(c)}" aria-label="Row ${i + 1}, ${esc(t.columns[j] || `column ${j + 1}`)}"></td>`).join("")}</tr>
        <tr class="hint" data-rhint="${i}"><td></td><td colspan="${t.columns.length}" class="muted mono" dir="ltr"></td></tr>`).join("")}</tbody></table></div>
      <button class="btn ghost" id="addraw" type="button">+ Row</button>
      ${[...t.headerFields, ...t.footerFields].length ? `<h3>Fields above and below the table</h3><dl class="kv">${[...t.headerFields, ...t.footerFields].map((f) => `<dt>${esc(f.label)}</dt><dd>${esc(f.value)}</dd>`).join("")}</dl>` : ""}`;
    bindHeader(pane); paintRaw();
    const full = () => { rederive(); render(); };
    pane.querySelectorAll<HTMLSelectElement>("[data-col]").forEach((sel) => (sel.onchange = () => {
      const col = +sel.dataset.col!, f = sel.value as Field | "";
      for (const k of FIELDS) if (p.columnMap[k] === col) p.columnMap[k] = -1;
      if (f) p.columnMap[f] = col;
      full();
    }));
    pane.querySelectorAll<HTMLInputElement>("[data-inc]").forEach((cb) => (cb.onchange = () => {
      const i = +cb.dataset.inc!;
      p.skipRows = cb.checked ? p.skipRows.filter((x) => x !== i) : [...p.skipRows, i];
      full();
    }));
    pane.querySelectorAll<HTMLInputElement>("input.rc").forEach((inp) => (inp.oninput = () => {
      const r = +inp.dataset.r!, c = +inp.dataset.cc!;
      undo.push({ i: r, c: String(c), before: t.rows[r][c], raw: true });
      t.rows[r][c] = inp.value;
      if (c === p.columnMap.itemName) p.names = p.names.filter((x) => x.row !== r); // a typed name wins over the auto-correction
      rederive(); paintRaw(); refreshCounts();
    }));
    $("#addraw").onclick = () => { t.rows.push(t.columns.map(() => "")); full(); };
  }
  const prettyRaw = () => { try { return JSON.stringify(JSON.parse(s?.raw || "{}"), null, 2); } catch { return s?.raw ?? ""; } };
  const clean = (d: Doc) => ({ ...d, lines: d.lines.map(({ bad, ...l }) => l), image: undefined });

  const headerBlock = (d: Doc, open = !matchMedia("(max-width: 900px)").matches) => `<details class="hdet" ${open ? "open" : ""}><summary><span>${esc(d.invoiceNumber || "No number")} · ${esc(d.supplier || "Supplier?")} · <bdi dir="ltr">${esc(d.date || "Date?")}</bdi> · <b class="mono">${num(d.total)}</b> ${esc(d.currency)}</span><span class="muted">Edit header</span></summary><div class="hfields">${HEAD.map(([k, l, n]) => `<label>${l}<input data-h="${k}" ${n ? 'inputmode="decimal" class="mono"' : ""} value="${esc(n ? (d[k] ?? "") : d[k])}"></label>`).join("")}
      <label>Currency<select data-h="currency"><option>IQD</option><option ${d.currency === "USD" ? "selected" : ""}>USD</option></select></label>
      <label>Type<select data-h="docType">${["purchase", "return", "statement"].map((t) => `<option ${d.docType === t ? "selected" : ""}>${t}</option>`).join("")}</select></label></div></details>`;
  const bindHeader = (pane: HTMLElement) => $$<HTMLInputElement | HTMLSelectElement>("[data-h]", pane).forEach((el) => (el.oninput = el.onchange = () => {
    const k = el.dataset.h as keyof Doc, n = HEAD.find((h) => h[0] === k)?.[2];
    edit(-1, k, n ? toNum(el.value) : el.value);
  }));

  function renderTable(pane: HTMLElement, d: Doc) {
    const built = !!rawOf(s), ro = built ? "readonly tabindex=\"-1\"" : "";
    pane.innerHTML = `${headerBlock(d)}${built ? `<p class="muted builtnote">Built from the <a href="#" id="toraw">As printed</a> tab. To change a value, fix the cell there.</p>` : ""}
      <div class="tbl"><table class="grid${built ? " built" : ""}"><thead><tr><th>#</th>${COLS.map(([, l]) => `<th>${l}</th>`).join("")}<th>Kind</th><th></th></tr></thead><tbody>
      ${d.lines.map((ln, i) => `<tr data-row="${i}" class="${ln.bad ? "bad" : "good"}"><td class="mono muted">${i + 1}</td>
        ${COLS.map(([k, l, n]) => `<td data-label="${l}" data-k="${k}"><input data-i="${i}" data-c="${k}" ${n ? 'inputmode="decimal"' : ""} value="${esc(ln[k])}" aria-label="Row ${i + 1} ${k}" ${ro} class="${ln.filled?.includes(k) ? "filled" : ""}${n ? " mono" : ""}"></td>`).join("")}
        <td data-label="Kind" data-k="lineType"><select data-i="${i}" data-c="lineType" ${built ? "disabled" : ""}><option value="sale">sale</option><option value="return" ${ln.lineType === "return" ? "selected" : ""}>return</option></select></td>
        <td data-k="del">${built ? "" : `<button class="btn ghost x" data-del="${i}" aria-label="Delete row ${i + 1}">✕</button>`}</td></tr>
        <tr class="hint" data-hint="${i}"><td></td><td colspan="${COLS.length + 2}" class="muted mono" dir="ltr">${hint(ln)}</td></tr>`).join("")}
      </tbody></table></div>${built ? "" : `<button class="btn ghost" id="addrow">+ Row</button>`}`;
    bindHeader(pane);
    document.getElementById("toraw")?.addEventListener("click", (e) => { e.preventDefault(); tab = "raw"; renderPane(); });
    if (built) return;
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
    const saveOff = !d || !dirty || s?.status === "approved";
    $<HTMLButtonElement>("#save").disabled = saveOff; $<HTMLButtonElement>("#m-save").disabled = saveOff;
    const rejOff = !s || s.status === "rejected" || s.status === "queued" || s.status === "reading";
    $<HTMLButtonElement>("#reject").disabled = rejOff; $<HTMLButtonElement>("#m-reject").disabled = rejOff;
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
    if (u.raw) { const w = work(); if (w) { w.t.rows[u.i][+u.c] = String(u.before); rederive(); } }
    else (u.i < 0 ? (d as any) : (d.lines[u.i] as any))[u.c] = u.before;
    if (d) validate(d); renderPane(); refreshCounts();
  }
  function nextFlagged() {
    if (!d) return;
    const ds = (document.activeElement as HTMLElement)?.dataset ?? {};
    const cur = ds.r != null ? lineOfRow(+ds.r) : Number(ds.i ?? -1);
    const bad = d.lines.map((l, i) => (l.bad ? i : -1)).filter((i) => i >= 0);
    const n = bad.find((i) => i > cur) ?? bad[0];
    if (n == null) return;
    focusRow(n);
  }

  // ---------- actions
  async function doApprove() {
    if (!s || !d) return;
    validate(d);
    const c = counts(d);
    const other = await findDuplicate(s.id, d.supplier, d.invoiceNumber);
    if (other && !confirm(`Invoice ${d.invoiceNumber} from ${d.supplier} was already approved on ${new Date(other.approvedAt).toLocaleDateString()} (dated ${other.date}). Approve it again?`)) return;
    if (c.flagged && !confirm(`${c.flagged} row(s) still fail the math check. Approve anyway?`)) return;
    const inv: Invoice = { ...(clean(d) as Doc), id: s.id, scanId: s.id, raw: rt ? JSON.stringify({ transcript: rt, plan }) : s.raw ?? "", verifiedRows: c.verified, flaggedRows: c.flagged, escalated: !!s.escalated, approvedAt: Date.now() };
    try {
      await approve(s, inv);
      syncInvoice(s.id); // index for Ask (Genkit RAG)
      if (rt) await patchScan(s.id, { transcriptJson: JSON.stringify(rt), plan, raw: inv.raw });
      dirty = false; render(); toast("Approved and saved", "ok");
      const next = scans.find((x) => x.id !== s!.id && (x.status === "needs_review" || x.status === "ready"));
      if (next) location.hash = `#/check/${next.id}`;
    } catch (e) { toast("Could not save: " + (e as Error).message, "err"); }
  }
  $("#approve").onclick = doApprove;
  async function doSave() {
    if (!s || !d) return;
    d.needsReview = validate(d);
    try {
      await patchScan(s.id, { doc: clean(d) as Doc, status: d.needsReview ? "needs_review" : "ready", ...(plan ? { plan } : {}), ...(rt ? { transcriptJson: JSON.stringify(rt), raw: JSON.stringify({ transcript: rt, plan }) } : {}) });
      dirty = false; undo.length = 0; render(); toast("Saved, not approved yet", "ok");
    } catch (e) { toast("Could not save: " + (e as Error).message, "err"); }
  }
  function doReject() {
    if (!s) return;
    const dlg = document.createElement("dialog"); dlg.className = "modal";
    dlg.innerHTML = `<form method="dialog" class="rejform"><h2>Reject this scan</h2><p class="muted">It won't be exported or used in answers. You can still fix and approve it later.</p>
      ${REASONS.map((r, i) => `<label class="radio"><input type="radio" name="r" value="${esc(r)}" ${i ? "" : "checked"}> ${esc(r)}</label>`).join("")}
      <input id="rnote" placeholder="Note (optional)" maxlength="140">
      <div class="row"><span class="sp"></span><button class="btn" value="cancel">Cancel</button><button class="btn pri danger-pri" value="ok">Reject</button></div></form>`;
    document.body.append(dlg); dlg.showModal();
    dlg.onclose = async () => {
      const ok = dlg.returnValue === "ok", reason = (dlg.querySelector<HTMLInputElement>("input[name=r]:checked")?.value ?? "") + ((dlg.querySelector<HTMLInputElement>("#rnote")?.value ?? "").trim() ? ` — ${dlg.querySelector<HTMLInputElement>("#rnote")!.value.trim()}` : "");
      dlg.remove();
      if (!ok || !s) return;
      if (s.status === "approved") { await unapprove(s.id); syncInvoice(s.id); }
      await patchScan(s.id, { status: "rejected", rejectReason: reason, ...(d ? { doc: clean(d) as Doc } : {}) });
      dirty = false; toast("Rejected. It stays here if you want to fix it later.");
      const next = scans.find((x) => x.id !== s!.id && (x.status === "needs_review" || x.status === "ready"));
      if (next) location.hash = `#/check/${next.id}`;
    };
  }
  $("#save").onclick = doSave; $("#m-save").onclick = doSave;
  $("#reject").onclick = doReject; $("#m-reject").onclick = doReject;
  $("#rerun").onclick = async () => {
    if (!s || !confirm("Read this photo again in the cloud? Your edits here will be replaced.")) return;
    if (s.status === "approved") { await unapprove(s.id); syncInvoice(s.id); }
    d = null; dirty = false; await requeue(s.id, true);
  };
  const doDelete = async () => { if (s && confirm("Delete this scan, its photo and its invoice? This can't be undone.")) { const id0 = s.id; await deleteScan(id0); syncInvoice(id0); location.hash = "#/check"; } };
  $("#del").onclick = doDelete; $("#m-del").onclick = doDelete;
  $("#m-rerun").onclick = () => $("#rerun").click();
  const nav = (k: number) => { const i = scans.findIndex((x) => x.id === id); const t = scans[i + k]; if (t) location.hash = `#/check/${t.id}`; };
  $("#prev").onclick = () => nav(-1); $("#next").onclick = () => nav(1);
  $("#m-prev").onclick = () => nav(-1); $("#m-next").onclick = () => nav(1);
  $("#m-approve").onclick = doApprove;

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); doApprove(); }
    else if (e.key === "Enter" && (e.target as HTMLElement).matches?.("[data-i],[data-h],input.rc")) { e.preventDefault(); nextFlagged(); }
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
const rawOf = (s?: Scan): Transcript | undefined => { try { return s?.transcriptJson ? JSON.parse(s.transcriptJson) : undefined; } catch { return undefined; } };
type Check = { ok: boolean; text: string; note?: string; row?: number };
/** Header checks, then one entry per item row in table order, then the total. */
function problems(d: Doc): Check[] {
  const out: Check[] = [
    { ok: !!d.supplier, text: d.supplier ? `Supplier: ${d.supplier}` : "Supplier is empty" },
    { ok: !!d.date, text: d.date ? `Date: ${d.date}` : "Date is empty" },
    { ok: !!d.invoiceNumber, text: d.invoiceNumber ? `Invoice #${d.invoiceNumber}` : "Invoice number is empty" },
  ];
  d.lines.forEach((l, i) => {
    const name = l.itemName || "(no name)", math = l.quantity != null && l.unitPrice != null ? `${num(l.quantity)} × ${num(l.unitPrice)} = ${num(l.quantity * l.unitPrice)}` : "";
    const notes = [l.filled?.length ? `${l.filled.map((f) => FIELD_LABEL[f as Field] ?? f).join(", ")} filled in (not printed)` : "", l.rawName ? `name corrected from “${l.rawName}”` : ""].filter(Boolean).join(" · ");
    const text = !l.bad ? `#${i + 1} · ${name} — ${math}` : !l.itemName ? `#${i + 1} · item name is empty`
      : l.quantity == null || l.unitPrice == null || l.lineTotal == null ? `#${i + 1} · ${name} — a number is missing` : `#${i + 1} · ${name} — ${math}, printed ${num(l.lineTotal)}`;
    out.push({ ok: !l.bad, text, note: notes || undefined, row: i });
  });
  const sum = d.lines.reduce((s, l) => s + (l.lineType === "return" ? -1 : 1) * Math.abs(l.lineTotal ?? 0), 0);
  out.push({ ok: totalOk(d), text: `Total: lines add up to ${num(sum)}; invoice says ${d.total == null ? "nothing" : num(d.total)}` });
  return out;
}
