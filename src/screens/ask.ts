import { answer, retrieve } from "../answer";
import { ask, claimQ, invoices, laptopOnline, patchQ, products, role, watchQuestions, type Q } from "../room";
import type { Source } from "../types";
import { $, esc, srcBadge, toast } from "../ui";

let qs: Q[] = [];

/** Answer one pending question on this device. The laptop answers everyone's; a phone only when the laptop is away. */
export async function answerOne(id: string) {
  if (!(await claimQ(id))) return;
  const q = qs.find((x) => x.id === id);
  if (!q) return;
  try {
    const [inv, prods] = await Promise.all([invoices(), products()]);
    const r = retrieve(q.q, inv, prods);
    const memory = qs.filter((x) => x.status === "done" && x.createdAt < q.createdAt).slice(0, 4).reverse();
    const a = await answer(q.q, r, memory, role === "laptop");
    await patchQ(id, { status: "done", answer: a.text, source: a.source, invoiceIds: r.invoiceIds });
  } catch (e) { await patchQ(id, { status: "done", answer: "Could not answer: " + (e as Error).message, source: "error" }); }
}

/** Laptop: answer questions asked from any device in the room. */
export function startAnswerer() {
  return watchQuestions((list) => { qs = list; if (role === "laptop") list.filter((x) => x.status === "pending").forEach((x) => answerOne(x.id)); });
}

export function mountAsk(root: HTMLElement) {
  root.innerHTML = `<section class="ask card">
    <div class="cardhead"><h2>Ask your invoices</h2><span class="muted">Answers use approved invoices only.</span></div>
    <form id="f" class="row"><input id="q" placeholder="What did I pay Aswar for spotlights last month?" aria-label="Question" required autocomplete="off"><button class="btn pri">Ask</button></form>
    <div class="row muted suggest">${["Which supplier raised prices most?", "How much did I spend this month?", "كم دفعت للمورد الشهر الماضي؟"].map((s) => `<button class="btn ghost" data-s="${esc(s)}">${esc(s)}</button>`).join("")}</div>
    <div id="thread" class="thread" aria-live="polite"></div></section>`;
  root.querySelectorAll<HTMLButtonElement>("[data-s]").forEach((b) => (b.onclick = () => { $<HTMLInputElement>("#q").value = b.dataset.s!; $<HTMLFormElement>("#f").requestSubmit(); }));
  $("#f").onsubmit = async (e) => {
    e.preventDefault();
    const inp = $<HTMLInputElement>("#q"), text = inp.value.trim(); if (!text) return;
    inp.value = "";
    try {
      const id = await ask(text);
      // Phone: if the laptop is away (or hasn't picked it up in 15 s), answer here in the cloud.
      if (role === "phone") setTimeout(() => { if (!laptopOnline() || qs.find((x) => x.id === id)?.status === "pending") answerOne(id); }, laptopOnline() ? 15_000 : 300);
    } catch (x) { toast("Could not ask: " + (x as Error).message, "err"); }
  };
  const off = watchQuestions((list) => {
    qs = list;
    const el = document.getElementById("thread"); if (!el) return;
    el.innerHTML = list.length ? list.map((x) => `<div class="qa"><p class="q">${esc(x.q)}</p>
      <div class="a">${x.status !== "done" ? `<span class="spin"></span> ${x.status === "pending" ? (laptopOnline() ? "Sent to the laptop…" : "Asking the cloud…") : "Thinking…"}`
        : `<p>${esc(x.answer)}</p><div class="row">${x.source === "error" ? "" : srcBadge(x.source as Source)}${(x.invoiceIds ?? []).map((i, n) => `<a class="srcchip" href="#/check/${esc(i)}">Invoice ${n + 1}</a>`).join("")}</div>`}</div></div>`).join("")
      : `<div class="empty"><p>Ask about suppliers, items, totals or price changes.</p></div>`;
  });
  return off;
}
