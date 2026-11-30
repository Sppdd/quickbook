import type { Doc, Transcript } from "./types";

// localStorage instead of Firestore (cut-list choice): works offline and needs no rules.
export interface Product { id: string; canonicalName: string; aliases: string[] }
export interface Price { productId: string; supplier: string; date: string; unitPrice: number; currency: string; docId?: string }
interface DB { docs: Doc[]; products: Product[]; prices: Price[]; transcripts: Transcript[] }

const KEY = "receipt-tracker-v1";
export const load = (): DB => {
  try { return { docs: [], products: [], prices: [], transcripts: [], ...JSON.parse(localStorage.getItem(KEY) ?? "{}") }; }
  catch { return { docs: [], products: [], prices: [], transcripts: [] }; }
};
const save = (db: DB) => localStorage.setItem(KEY, JSON.stringify(db));

// Normalize: strip Arabic diacritics/tatweel, unify alef/yaa/taa-marbuta, collapse spaces.
export const norm = (s: string) =>
  s.toLowerCase().replace(/[ً-ْـ]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه")
    .replace(/\s+/g, " ").trim();

/** Same supplier + same invoice number = same invoice, ignoring spacing, case and Eastern vs Western digits. Empty number → no key. */
export const dupKey = (supplier: string, number: string) => {
  const n = number.replace(/[٠-٩]/g, (c) => String(c.charCodeAt(0) - 0x660)).replace(/[^0-9a-z\u0600-\u06ff]/gi, "").toLowerCase();
  return n ? `${norm(supplier)}|${n}` : "";
};

export function saveDoc(d: Doc) {
  const db = load();
  db.docs = [d, ...db.docs.filter((x) => x.id !== d.id)];
  db.prices = db.prices.filter((p) => p.docId !== d.id);
  for (const l of d.lines) {
    if (l.lineType !== "sale" || !l.itemName || l.unitPrice == null) continue;
    const key = norm(l.itemName);
    let p = db.products.find((x) => norm(x.canonicalName) === key || x.aliases.some((a) => norm(a) === key));
    if (!p) { p = { id: crypto.randomUUID(), canonicalName: l.itemName, aliases: [] }; db.products.push(p); }
    else if (!p.aliases.includes(l.itemName) && p.canonicalName !== l.itemName) p.aliases.push(l.itemName);
    db.prices.push({ productId: p.id, supplier: d.supplier, date: d.date, unitPrice: l.unitPrice, currency: d.currency, docId: d.id });
  }
  save(db);
}

/** Percent change between the two most recent prices (by date) of a product, or null. */
export function change(prices: Price[]): number | null {
  const s = [...prices].sort((a, b) => a.date.localeCompare(b.date));
  if (s.length < 2) return null;
  const [a, b] = [s[s.length - 2].unitPrice, s[s.length - 1].unitPrice];
  return a ? ((b - a) / a) * 100 : null;
}

export function saveTranscript(t: Transcript) {
  const db = load(); db.transcripts = [t, ...db.transcripts.filter((x) => x.id !== t.id)]; save(db);
}
export function deleteTranscript(id: string) {
  const db = load(); db.transcripts = db.transcripts.filter((x) => x.id !== id); save(db);
}
