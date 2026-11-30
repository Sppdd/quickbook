// Docs: any PDF or photo → parsed blocks (type, page, position, confidence) → chunks → Genkit RAG index.
// Viewer follows the Parse Studio layout: page with block boxes on the left, Blocks / Markdown / JSON / Chunks on the right.
import { deleteDocument, pageImages, toMarkdown, uploadDocument, watchDoc, watchDocs, type DocBlock, type DocMeta, type Parsed } from "../docs";
import { $, $$, esc, secs, toast } from "../ui";

type Tab = "blocks" | "markdown" | "json" | "chunks";
const STATUS: Record<DocMeta["status"], string> = { uploading: "neutral", parsing: "busy", indexed: "ok", error: "err" };
const statusChip = (s: DocMeta["status"]) => `<span class="chip ${STATUS[s]}">${s === "indexed" ? "Indexed" : s === "parsing" ? "Parsing…" : s === "uploading" ? "Uploading…" : "Error"}</span>`;
const TYPE_COLOR: Record<string, string> = { heading: "t-head", paragraph: "t-text", table: "t-table", key_value: "t-kv", list: "t-text", figure: "t-fig", signature: "t-fig" };

/** Minimal, safe Markdown → HTML: escapes first, then bold, headings, tables, line breaks. */
export function md(src: string): string {
  const lines = esc(src).split("\n"), out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\|.*\|$/.test(l.trim())) {
      const rows: string[][] = [];
      while (i < lines.length && /^\|.*\|$/.test(lines[i].trim())) { if (!/^\|[\s\-:|]+\|$/.test(lines[i].trim())) rows.push(lines[i].trim().slice(1, -1).split("|").map((c) => c.trim())); i++; }
      i--;
      out.push(`<div class="tbl"><table class="mdt">${rows.map((r, j) => `<tr>${r.map((c) => (j ? `<td>${c}</td>` : `<th>${c}</th>`)).join("")}</tr>`).join("")}</table></div>`);
    } else if (/^#{1,6}\s/.test(l)) out.push(`<h4>${l.replace(/^#+\s/, "")}</h4>`);
    else if (/^\s*[-*]\s/.test(l)) out.push(`<div class="li">• ${l.replace(/^\s*[-*]\s/, "")}</div>`);
    else out.push(l ? `<p>${l}</p>` : "");
  }
  return out.join("").replace(/\*\*(.+?)\*\*/g, "<b>$1</b>");
}

export function mountDocs(root: HTMLElement, id?: string) {
  return id ? viewer(root, id) : list(root);
}

function list(root: HTMLElement) {
  root.innerHTML = `<section class="docs">
    <div class="addcard card"><div><h2>Documents</h2><p class="muted">Contracts, statements, price lists, receipts: any PDF or photo. Each is parsed into blocks and tables, then indexed so Ask can answer from it with citations.</p></div>
      <label class="btn pri big" for="dfile">+ Add document</label><input id="dfile" type="file" accept="application/pdf,image/jpeg,image/png" multiple hidden></div>
    <div id="dprog" class="muted" aria-live="polite"></div>
    <div id="dlist"></div></section>`;
  const input = $<HTMLInputElement>("#dfile");
  input.onchange = async () => {
    const files = [...(input.files ?? [])]; input.value = "";
    for (const f of files) {
      try { const r = await uploadDocument(f, (s) => ($("#dprog").textContent = `${f.name}: ${s}`)); toast(`${f.name}: ${r.pages} page(s), ${r.chunks} chunks indexed`, "ok"); }
      catch (e) { toast(`${f.name}: ${(e as Error).message}`, "err"); }
    }
    $("#dprog").textContent = "";
  };
  return watchDocs((docs) => {
    const el = document.getElementById("dlist"); if (!el) return;
    el.innerHTML = docs.length ? `<div class="doclist">${docs.map((d) => `<a class="doccard card" href="#/docs/${esc(d.id)}">
        <div class="row"><span class="dicon">${d.mimeType === "application/pdf" ? "PDF" : "IMG"}</span><b class="dname">${esc(d.title || d.name)}</b>${statusChip(d.status)}</div>
        <p class="muted">${esc(d.summary ?? d.error ?? d.name)}</p>
        <div class="dstats mono">${d.pages ?? d.previewPages ?? "–"} pages · ${d.blocks ?? "–"} blocks · ${d.chunkCount ?? "–"} chunks${d.timings ? ` · ${secs(d.timings.parseMs + d.timings.indexMs)}` : ""}</div></a>`).join("")}</div>`
      : `<div class="empty card"><p>No documents yet. Add a PDF or a photo to make it searchable.</p></div>`;
  });
}

function viewer(root: HTMLElement, id: string) {
  const [, , , pageArg, blockArg] = location.hash.split("/");
  let meta: DocMeta | undefined, parsed: Parsed | undefined, imgs: string[] = [], page = Math.max(1, +(pageArg || 1)), tab: Tab = "blocks", hi = blockArg ?? "";
  root.innerHTML = `<section class="check docview">
    <div class="ctx card"><div class="ctxrow"><div class="meta" id="dmeta"></div>
      <div class="actions"><a class="btn ghost" href="#/docs">‹ All documents</a><button class="btn ghost" id="dcopy">Copy JSON</button><button class="btn ghost danger" id="ddel">Delete</button></div></div>
      <div class="stats" id="dstats"></div></div>
    <div class="work">
      <section class="photo card"><div class="tools"><div class="grp"><button class="btn ghost" id="pprev" aria-label="Previous page">‹</button><span class="mono" id="pnum"></span><button class="btn ghost" id="pnext" aria-label="Next page">›</button></div>
        <div class="grp"><label class="mono boxes"><input type="checkbox" id="showb" checked> Boxes</label></div></div>
        <div class="viewport docvp" id="dvp"><div class="pagewrap" id="pw"><img id="pimg" alt="Page preview"><div id="boxes"></div></div></div></section>
      <section class="data card"><div class="tabbar" role="tablist">${(["blocks", "markdown", "json", "chunks"] as Tab[]).map((t) => `<button role="tab" data-dt="${t}">${{ blocks: "Blocks", markdown: "Markdown", json: "JSON", chunks: "Chunks" }[t]}</button>`).join("")}</div>
        <div id="dpane" class="pane"></div></section>
    </div></section>`;

  const blocksOf = (p: number) => parsed?.pages.find((x) => x.page === p)?.blocks ?? [];
  function renderPage() {
    const n = Math.max(imgs.length, parsed?.pages.length ?? 1);
    page = Math.min(Math.max(1, page), n);
    $("#pnum").textContent = `${page} / ${n}`;
    $<HTMLImageElement>("#pimg").src = imgs[page - 1] ?? "";
    const show = $<HTMLInputElement>("#showb").checked;
    $("#boxes").innerHTML = !show ? "" : blocksOf(page).filter((b) => b.bbox?.length === 4).map((b) => {
      const [x, y, w, h] = b.bbox!.map((v) => Math.min(1, Math.max(0, v)) * 100);
      return `<div class="bbox ${TYPE_COLOR[b.type] ?? "t-text"}${b.id === hi ? " hi" : ""}" data-b="${esc(b.id)}" style="left:${x}%;top:${y}%;width:${w}%;height:${h}%">
        <span class="blabel">${esc(b.type)} ${Math.round((b.confidence ?? 1) * 100)}%</span></div>`;
    }).join("");
    $$<HTMLElement>(".bbox", root).forEach((el) => (el.onclick = () => { hi = el.dataset.b!; tab = "blocks"; renderPane(); renderPage(); document.getElementById(`blk-${hi}`)?.scrollIntoView({ block: "center", behavior: "smooth" }); }));
  }
  const blockHtml = (b: DocBlock) => `<div class="blk${b.id === hi ? " hi" : ""}" id="blk-${esc(b.id)}" data-b="${esc(b.id)}">
    <div class="bhead"><span class="chip ${TYPE_COLOR[b.type] ?? ""}">${esc(b.type)}</span><span class="mono muted">${esc(b.id)} · ${Math.round((b.confidence ?? 1) * 100)}%</span></div>
    <div class="bbody">${b.type === "table" && b.table ? md([`| ${b.table.columns.join(" | ")} |`, ...b.table.rows.map((r) => `| ${r.cells.join(" | ")} |`)].join("\n")) : md(b.markdown)}</div></div>`;
  function renderPane() {
    $$<HTMLButtonElement>("[data-dt]", root).forEach((b) => b.setAttribute("aria-selected", String(b.dataset.dt === tab)));
    const pane = $("#dpane");
    if (!parsed) { pane.innerHTML = `<div class="empty">${meta?.status === "error" ? `<p class="err">${esc(meta.error)}</p>` : `<span class="spin"></span><p>${meta?.status === "uploading" ? "Uploading…" : "Parsing with Genkit…"}</p>`}</div>`; return; }
    if (tab === "blocks") pane.innerHTML = parsed.pages.map((p) => `<h3>Page ${p.page}</h3>${p.blocks.map(blockHtml).join("")}`).join("");
    else if (tab === "markdown") pane.innerHTML = `<pre class="code">${esc(toMarkdown(parsed))}</pre>`;
    else if (tab === "json") pane.innerHTML = `<pre class="code">${esc(JSON.stringify(parsed, null, 2))}</pre>`;
    else {
      const ch: { text: string; page: number; kind: string }[] = JSON.parse(meta?.chunksJson || "[]");
      pane.innerHTML = `<p class="muted">${ch.length} chunks embedded (gemini-embedding-001, 768 dims) into Firestore vector search.</p>${ch.map((c, i) => `<div class="blk"><div class="bhead"><span class="chip">${esc(c.kind)}</span><span class="mono muted">#${i + 1} · page ${c.page} · ${c.text.length} chars</span></div><pre class="stream">${esc(c.text)}</pre></div>`).join("")}`;
    }
    pane.querySelectorAll<HTMLElement>(".blk[data-b]").forEach((el) => {
      el.onmouseenter = () => { const b = root.querySelector(`.bbox[data-b="${CSS.escape(el.dataset.b!)}"]`); b?.classList.add("hover"); };
      el.onmouseleave = () => root.querySelectorAll(".bbox.hover").forEach((x) => x.classList.remove("hover"));
      el.onclick = () => { const pg = parsed!.pages.find((p) => p.blocks.some((b) => b.id === el.dataset.b)); if (pg) { page = pg.page; hi = el.dataset.b!; renderPage(); } };
    });
    if (hi) document.getElementById(`blk-${hi}`)?.scrollIntoView({ block: "center" });
  }
  $$<HTMLButtonElement>("[data-dt]", root).forEach((b) => (b.onclick = () => { tab = b.dataset.dt as Tab; renderPane(); }));
  $("#pprev").onclick = () => { page--; renderPage(); };
  $("#pnext").onclick = () => { page++; renderPage(); };
  $("#showb").onchange = renderPage;
  $("#dcopy").onclick = () => parsed && navigator.clipboard.writeText(JSON.stringify(parsed, null, 2)).then(() => toast("Copied", "ok"));
  $("#ddel").onclick = async () => { if (confirm("Delete this document and its previews?")) { await deleteDocument(id); location.hash = "#/docs"; } };

  pageImages(id).then((x) => { imgs = x; renderPage(); });
  return watchDoc(id, (m) => {
    meta = m;
    if (!m) { $("#dmeta").innerHTML = `<span class="docname">Deleted</span>`; return; }
    try { parsed = m.parseJson ? JSON.parse(m.parseJson) : undefined; } catch { parsed = undefined; }
    $("#dmeta").innerHTML = `<span class="docname">${esc(m.title || m.name)}</span>${statusChip(m.status)}<span class="src cloud">Genkit · Cloud</span>`;
    $("#dstats").innerHTML = `<span><b class="mono">${m.pages ?? "–"}</b> pages</span><span><b class="mono">${m.blocks ?? "–"}</b> blocks</span><span><b class="mono">${m.chunkCount ?? "–"}</b> chunks</span>${m.timings ? `<span><b class="mono">${secs(m.timings.parseMs)}</b> parse</span><span><b class="mono">${secs(m.timings.indexMs)}</b> embed + index</span>` : ""}`;
    renderPage(); renderPane();
  });
}

