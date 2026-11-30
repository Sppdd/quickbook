// "Ask your invoices": code finds the rows and computes the numbers; the model only phrases the answer.
// On-device is single-turn, so the app keeps its own memory (last 4 Q/A pairs) and puts it in the prompt.
import { norm } from "./store";
import type { Invoice } from "./types";

export interface Retrieved { rows: (string | number | null)[][]; computed: Record<string, unknown>; invoiceIds: string[]; trend: boolean }

const iso = (d: Date) => d.toISOString().slice(0, 10);
/** Date range named in the question (English or Arabic), or null. */
export function dateRange(q: string, now = new Date()): [string, string] | null {
  const y = now.getFullYear(), m = now.getMonth(), t = q.toLowerCase();
  const month = (yy: number, mm: number): [string, string] => [iso(new Date(Date.UTC(yy, mm, 1))), iso(new Date(Date.UTC(yy, mm + 1, 0)))];
  if (/last month|previous month|الشهر الماضي|الشهر السابق/.test(t)) return month(y, m - 1);
  if (/this month|هذا الشهر/.test(t)) return month(y, m);
  if (/last week|الأسبوع الماضي|الاسبوع الماضي/.test(t)) { const e = new Date(now); e.setDate(e.getDate() - 7); return [iso(e), iso(now)]; }
  if (/this year|هذه السنة|هذا العام/.test(t)) return [`${y}-01-01`, `${y}-12-31`];
  if (/last year|السنة الماضية|العام الماضي/.test(t)) return [`${y - 1}-01-01`, `${y - 1}-12-31`];
  const ym = t.match(/(20\d\d)-(\d\d)/); if (ym) return month(+ym[1], +ym[2] - 1);
  return null;
}

const mentions = (q: string, name: string) => {
  const n = norm(name); if (!n) return false;
  return q.includes(n) || n.split(" ").filter((w) => w.length >= 3).some((w) => q.includes(w));
};

export function retrieve(question: string, invoices: Invoice[], aliases: { name: string; aliases: string[] }[], now = new Date()): Retrieved {
  const q = norm(question), range = dateRange(question, now);
  const suppliers = [...new Set(invoices.map((i) => i.supplier))].filter((s) => mentions(q, s));
  const items = aliases.filter((p) => [p.name, ...p.aliases].some((n) => mentions(q, n))).map((p) => [p.name, ...p.aliases].map(norm));
  const lines = invoices
    .filter((i) => !range || (i.date >= range[0] && i.date <= range[1]))
    .filter((i) => !suppliers.length || suppliers.includes(i.supplier))
    .flatMap((i) => i.lines.map((l) => ({ i, l })))
    .filter(({ l }) => !items.length || items.some((ns) => ns.includes(norm(l.itemName))))
    .sort((a, b) => b.i.date.localeCompare(a.i.date));

  // Exact numbers computed here, over all matching lines (not only the 40 shown).
  const spend: Record<string, number> = {}, byItem: Record<string, { first: number; last: number; n: number; sum: number; firstDate: string; lastDate: string }> = {};
  for (const { i, l } of [...lines].reverse()) {
    const k = `${i.supplier} (${i.currency})`;
    spend[k] = (spend[k] ?? 0) + (l.lineType === "return" ? -1 : 1) * Math.abs(l.lineTotal ?? 0);
    if (l.unitPrice == null || l.lineType !== "sale") continue;
    const key = `${l.itemName} @ ${i.supplier}`, b = byItem[key];
    if (!b) byItem[key] = { first: l.unitPrice, last: l.unitPrice, n: 1, sum: l.unitPrice, firstDate: i.date, lastDate: i.date };
    else Object.assign(b, { last: l.unitPrice, n: b.n + 1, sum: b.sum + l.unitPrice, lastDate: i.date });
  }
  const priceChanges = Object.entries(byItem).filter(([, b]) => b.n > 1)
    .map(([k, b]) => ({ item: k, from: b.first, to: b.last, changePct: +(((b.last - b.first) / b.first) * 100).toFixed(1), firstDate: b.firstDate, lastDate: b.lastDate }))
    .sort((a, b) => b.changePct - a.changePct).slice(0, 10);
  const avgPrice = Object.fromEntries(Object.entries(byItem).slice(0, 20).map(([k, b]) => [k, +(b.sum / b.n).toFixed(2)]));
  return {
    rows: lines.slice(0, 40).map(({ i, l }) => [i.date, i.supplier, i.invoiceNumber, l.itemName, l.quantity, l.unitPrice, l.lineTotal, i.currency, l.lineType]),
    computed: { filters: { dateRange: range, suppliers, itemsMatched: items.length }, matchingLines: lines.length, matchingInvoices: new Set(lines.map((x) => x.i.id)).size, spendBySupplier: spend, avgUnitPrice: avgPrice, priceChanges },
    invoiceIds: [...new Set(lines.slice(0, 40).map((x) => x.i.scanId))].slice(0, 8),
    trend: /rais|increas|most|compar|trend|chang|cheap|expens|ارتفع|زاد|زياد|مقارن|أكثر|اكثر|أرخص|ارخص|أغلى|اغلى/.test(question.toLowerCase()),
  };
}

export function buildPrompt(question: string, r: Retrieved, memory: { q: string; answer?: string }[]) {
  return `You answer questions about a shop's approved supplier invoices.
Rules: use ONLY the data below. The numbers in "computed" are exact; use them instead of doing your own arithmetic. If the data does not contain the answer, say that it is not in the approved invoices. Never guess. Answer in 1-3 short sentences, in the same language as the question.
${memory.length ? "\nEarlier in this conversation:\n" + memory.map((m) => `Q: ${m.q}\nA: ${m.answer ?? ""}`).join("\n") + "\n" : ""}
Data rows [date, supplier, invoice, item, qty, unitPrice, lineTotal, currency, kind]:
${JSON.stringify(r.rows)}
computed: ${JSON.stringify(r.computed)}

Question: ${question}`;
}

