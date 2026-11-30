import { download, downloadJson, invoiceRows, transcriptRows } from "../csv";
import { invoices } from "../room";
import { norm } from "../store";
import type { Invoice, Transcript } from "../types";
import { $, esc, num, srcBadge } from "../ui";

/** % change of each line's unit price vs. the previous approved price of the same item (by date). */
export function priceChanges(all: Invoice[]): Map<string, number> {
  const out = new Map<string, number>(), last = new Map<string, number>();
  const lines = all.flatMap((inv) => inv.lines.map((l, i) => ({ key: `${inv.id}:${i}`, item: norm(l.itemName), date: inv.date, price: l.unitPrice, sale: l.lineType === "sale" })))
    .filter((x) => x.item && x.price != null && x.sale).sort((a, b) => a.date.localeCompare(b.date));
  for (const x of lines) {
    const prev = last.get(x.item);
    if (prev) out.set(x.key, ((x.price! - prev) / prev) * 100);
    last.set(x.item, x.price!);
  }
  return out;
}

export function mountExport(root: HTMLElement) {
  root.innerHTML = `<section class="export"><div class="card">
    <div class="cardhead"><h2>Approved invoices</h2>
      <div class="row"><select id="sup" aria-label="Supplier"><option value="">All suppliers</option></select>
      <button class="btn" id="csv" title="One row per item, for spreadsheets and accounting tools">Export CSV</button><button class="btn" id="printed" title="Each invoice laid out exactly as printed">As printed CSV</button><button class="btn" id="json">Export JSON</button></div></div>
    <p class="muted">Only invoices a person approved are exported. Price changes of 5% or more against the item's previous price are highlighted.</p>
    <div id="list"><div class="empty"><span class="spin"></span></div></div></div></section>`;
  let all: Invoice[] = [];
  const pick = () => { const s = $<HTMLSelectElement>("#sup").value; return all.filter((i) => !s || i.supplier === s); };
  const render = () => {
    const list = pick(), ch = priceChanges(all);
    $("#list").innerHTML = !list.length ? `<div class="empty"><p>No approved invoices yet. Approve one on the Check screen.</p><a class="btn pri" href="#/check">Go to Check</a></div>`
      : `<div class="tbl"><table class="grid"><thead><tr><th>Date</th><th>Supplier</th><th>Invoice</th><th>Item</th><th>Qty</th><th>Unit price</th><th>Change</th><th>Line total</th><th>Trust</th></tr></thead><tbody>
      ${list.flatMap((inv) => inv.lines.map((l, i) => {
        const c = ch.get(`${inv.id}:${i}`), big = c != null && Math.abs(c) >= 5;
        return `<tr class="${big ? "pricejump" : ""}"><td class="mono">${esc(inv.date)}</td><td>${esc(inv.supplier)}</td><td><a href="#/check/${esc(inv.scanId)}">${esc(inv.invoiceNumber || "—")}</a></td>
          <td>${esc(l.itemName)}</td><td class="mono">${num(l.quantity)}</td><td class="mono">${num(l.unitPrice)} ${esc(inv.currency)}</td>
          <td class="mono ${c == null ? "" : c > 0 ? "up" : "down"}">${c == null ? "" : `${c > 0 ? "▲" : "▼"} ${Math.abs(c).toFixed(1)}%`}</td><td class="mono">${num(l.lineTotal)}</td>
          <td>${i ? "" : `${srcBadge(inv.inferenceSource, inv.escalated)} <span class="muted">${inv.verifiedRows}/${inv.lines.length} ✓</span>`}</td></tr>`;
      })).join("")}</tbody></table></div>`;
  };
  invoices().then((x) => {
    all = x.sort((a, b) => b.date.localeCompare(a.date));
    $("#sup").innerHTML += [...new Set(all.map((i) => i.supplier).filter(Boolean))].sort().map((s) => `<option>${esc(s)}</option>`).join("");
    render();
  }).catch((e) => ($("#list").innerHTML = `<p class="err">${esc(e.message)}</p>`));
  $("#sup").onchange = render;
  const stamp = () => new Date().toISOString().slice(0, 10);
  $("#csv").onclick = () => download(`quickbook-invoices-${stamp()}.csv`, invoiceRows(pick()));
  // Each invoice exactly as printed (its own columns), one block after another.
  $("#printed").onclick = () => {
    const blocks = pick().flatMap((inv) => {
      let t: Transcript | undefined;
      try { t = JSON.parse(inv.raw || "{}").transcript; } catch { /* older invoice without a raw copy */ }
      return [[`${inv.supplier} · ${inv.invoiceNumber} · ${inv.date}`], ...(t ? transcriptRows(t) : invoiceRows([inv]).slice(1)), []];
    });
    download(`quickbook-as-printed-${stamp()}.csv`, blocks);
  };
  $("#json").onclick = () => downloadJson(`quickbook-invoices-${stamp()}.json`, pick());
}
