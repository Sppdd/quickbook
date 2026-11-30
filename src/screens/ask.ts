// Ask: retrieval-augmented answers over documents and approved invoices (Genkit flow in Cloud Functions),
// every fact cited back to the page or invoice it came from.
import { askDocs, reindexRoom, type Citation } from "../docs";
import { ask, patchQ, roomId, watchQuestions, type Q } from "../room";
import { $, esc, toast } from "../ui";
import { md } from "./docs";

let qs: Q[] = [];
const href = (c: Citation) => (c.source === "invoice" ? `#/check/${c.scanId ?? c.docId}` : `#/docs/${c.docId}/${c.page}/${c.blockIds[0] ?? ""}`);

async function send(text: string) {
  const id = await ask(text);
  const history = qs.filter((x) => x.status === "done" && x.answer).slice(0, 4).reverse().map((x) => ({ q: x.q, a: x.answer! }));
  try {
    const r = (await askDocs({ roomId, question: text, history })).data;
    await patchQ(id, { status: "done", answer: r.answer, citations: r.citations, confidence: r.confidence, notFound: r.notFound, followUps: r.followUps, ms: r.ms, source: "cloud" });
  } catch (e) { await patchQ(id, { status: "error", answer: (e as Error).message }); }
}

/** [c2]-style refs in the answer become numbered links to the cited source. */
function answerHtml(x: Q) {
  const cites = x.citations ?? [];
  return md(x.answer ?? "").replace(/\[c(\d+)\]/g, (_, n) => {
    const i = cites.findIndex((_c, k) => k === +n - 1);
    return i >= 0 ? `<a class="ref" href="${esc(href(cites[i]))}" title="${esc(cites[i].quote)}">${i + 1}</a>` : "";
  });
}

export function mountAsk(root: HTMLElement) {
  root.innerHTML = `<section class="ask card">
    <div class="cardhead"><h2>Ask your documents</h2><span class="muted">Answers come only from your documents and approved invoices, with sources. <button class="btn ghost" id="reindex" type="button">Re-index invoices</button></span></div>
    <div class="row muted suggest">${["Which supplier raised prices most?", "What did I pay for spotlights this month?", "What are the payment terms?", "كم مجموع فواتير الشهر الماضي؟"].map((s) => `<button class="btn ghost" data-s="${esc(s)}">${esc(s)}</button>`).join("")}</div>
    <div id="thread" class="thread" aria-live="polite"></div>
    <form id="f" class="row"><input id="q" placeholder="Ask about suppliers, prices, terms, totals…" aria-label="Question" required autocomplete="off" maxlength="500"><button class="btn pri">Ask</button></form></section>`;
  const go = (t: string) => send(t).catch((e) => toast("Could not ask: " + (e as Error).message, "err"));
  root.querySelectorAll<HTMLButtonElement>("[data-s]").forEach((b) => (b.onclick = () => go(b.dataset.s!)));
  $("#f").onsubmit = (e) => { e.preventDefault(); const i = $<HTMLInputElement>("#q"), t = i.value.trim(); if (t) { i.value = ""; go(t); } };
  $("#reindex").onclick = async () => { try { const r = await reindexRoom({ roomId }); toast(`${r.data.invoices} invoices indexed`, "ok"); } catch (e) { toast((e as Error).message, "err"); } };
  return watchQuestions((list) => {
    qs = list;
    const el = document.getElementById("thread"); if (!el) return;
    el.innerHTML = list.length ? list.map((x) => `<div class="qa"><p class="q">${esc(x.q)}</p>
      <div class="a ${x.notFound ? "nf" : ""}">${x.status === "pending" || x.status === "answering" ? `<span class="spin"></span> Searching your documents…`
        : x.status === "error" ? `<p class="err">${esc(x.answer)}</p>`
        : `${x.notFound ? `<span class="chip warn">Not in your documents</span>` : ""}<div class="md">${answerHtml(x)}</div>
          <div class="row cites">${(x.citations ?? []).map((c, i) => `<a class="srcchip" href="${esc(href(c))}" title="${esc(c.quote)}"><b>${i + 1}</b> ${esc(c.name)}${c.source === "document" ? ` · p.${c.page}` : ""}</a>`).join("")}</div>
          <div class="row meta2"><span class="src cloud">Genkit · Cloud</span>${x.confidence ? `<span class="chip ${x.confidence === "high" ? "ok" : x.confidence === "low" ? "warn" : ""}">${esc(x.confidence)} confidence</span>` : ""}${x.ms ? `<span class="muted mono">${(x.ms / 1000).toFixed(1)} s</span>` : ""}</div>
          ${(x.followUps ?? []).length ? `<div class="row follow">${x.followUps!.map((f) => `<button class="btn ghost" data-f="${esc(f)}">${esc(f)}</button>`).join("")}</div>` : ""}`}</div></div>`).join("")
      : `<div class="empty"><p>Add documents in Docs or approve invoices, then ask anything about them.</p></div>`;
    el.querySelectorAll<HTMLButtonElement>("[data-f]").forEach((b) => (b.onclick = () => go(b.dataset.f!)));
  });
}
