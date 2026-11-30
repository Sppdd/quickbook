import { getGenerativeModel, InferenceMode, ThinkingLevel } from "firebase/ai";
import { ai } from "./firebase";
import type { Doc, KV, Line, Source, Stage, Transcript } from "./types";
import type { Rect, Template } from "./templates";
import { mergeRows, mergeStrip, stripRects } from "./strips";
import { validate } from "./validate";

export type Mode = "prefer-device" | "prefer-cloud";
type RunMode = Mode | "cloud-only";
export const DEFAULT_CLOUD_MODEL = "gemini-3.8-flash";
/** Stronger model used once when the math check fails (stable, no billing needed). */
export const ESCALATE_MODEL = "gemini-4-hydrogen";

export interface Opts {
  mode: Mode; cloudModel: string;
  arabic: boolean;   // declare Arabic as an expected input language to the on-device model
  thinking: boolean; // request thought summaries (cloud only; ignored on-device)
  high?: boolean;    // thinkingLevel HIGH (cloud only), used for escalation
  onStage?: (s: string) => void; onDone?: (label: string, source: Source, ms: number) => void; onText?: (t: string) => void; onThought?: (t: string) => void;
}

// Plain JSON Schemas: used as responseJsonSchema (cloud) and responseConstraint (on-device).
const str = { type: "string" };
const num = { type: ["number", "null"] };
const obj = (properties: object) => ({ type: "object", properties });
const header = { supplier: str, documentType: { type: "string", enum: ["purchase", "return", "statement"] }, invoiceNumber: str, date: { type: "string", description: "ISO yyyy-mm-dd, empty if unknown" }, currency: { type: "string", enum: ["IQD", "USD"] } };
const table = { lines: { type: "array", items: obj({ itemCode: str, itemName: str, unit: str, quantity: num, unitPrice: num, lineTotal: num, lineType: { type: "string", enum: ["sale", "return"] } }) } };
const footer = { total: num, previousBalance: num, remainingBalance: num };
const S = { header: obj(header), table: obj(table), footer: obj(footer), full: obj({ ...header, ...table, ...footer }) };

const BASE = `Read Arabic text and Eastern Arabic digits (٠١٢٣٤٥٦٧٨٩) and return all numbers as plain Western digits with no separators. Copy every number exactly as printed, even when quantity × price or the total does not add up: never correct, recompute or round a printed value (the app checks the math itself). Leave a field empty or null instead of guessing. Rows marked مرتجع are returns (lineType "return"), others are "sale". اقرأ النص العربي والأرقام الهندية وأعدها بأرقام عادية، ولا تخمّن؛ اترك الحقل فارغاً إذا لم يكن واضحاً.`;
const notes = (t: Template | null) => (t?.notes ? `\nSupplier rules: ${t.notes}` : "");

const prompts = {
  full: (t: Template | null) => `${BASE}\nExtract the whole invoice: header, every item row, and the totals.${notes(t)}`,
  header: (t: Template) => `${BASE}\nThis image is the header of an invoice. Return the supplier (the company or account the document belongs to, not a product brand), invoice number, the invoice date as yyyy-mm-dd (the date of the document itself, not per-row dates) and the currency.${notes(t)}`,
  table: (t: Template) => `${BASE}\nThis image shows part of the items table of an invoice. Columns in reading order: ${t.columns.split(",").map((c) => c.trim()).join(", ")} ("ignore" columns must be skipped). Return one object per row, top to bottom. Prices can be large (e.g. 6500 or 162500): copy every digit exactly. Skip rows cut off by the image edge and any header row.${notes(t)}`,
  footer: (t: Template) => `${BASE}\nThis image is the footer of an invoice. Return the total, the previous balance and the remaining balance.${notes(t)}`,
};

// The one place AI Logic models are created: hybrid mode + structured output on both paths.
export function createModel(mode: RunMode, schema: object, o: Pick<Opts, "cloudModel" | "arabic" | "thinking" | "high">) {
  const m = mode === "cloud-only" ? InferenceMode.ONLY_IN_CLOUD : mode === "prefer-cloud" ? InferenceMode.PREFER_IN_CLOUD : InferenceMode.PREFER_ON_DEVICE;
  const createOptions = o.arabic ? { expectedInputs: [{ type: "text", languages: ["en", "ar"] }, { type: "image" }], expectedOutputs: [{ type: "text", languages: ["en"] }] } : undefined;
  return getGenerativeModel(ai, {
    mode: m,
    inCloudParams: { model: o.cloudModel, generationConfig: { responseMimeType: "application/json", responseJsonSchema: schema, ...(o.thinking || o.high ? { thinkingConfig: { ...(o.thinking ? { includeThoughts: true } : {}), ...(o.high ? { thinkingLevel: ThinkingLevel.HIGH } : {}) } } : {}) } as any },
    onDeviceParams: { ...(createOptions ? { createOptions: createOptions as any } : {}), promptOptions: { responseConstraint: schema } as any },
  });
}

/** Must be called from a user click; downloads Gemini Nano if needed. */
export const initDevice = (mode: Mode, arabic: boolean, onProgress: (p: number) => void) =>
  createModel(mode, S.full, { cloudModel: DEFAULT_CLOUD_MODEL, arabic, thinking: false }).initializeDeviceModel(onProgress);

export async function crop(bmp: ImageBitmap, r: Rect = [0, 0, 1, 1], max = 1600): Promise<Blob> {
  const [x, y, w, h] = r, sw = bmp.width * w, sh = bmp.height * h, k = Math.min(1, max / Math.max(sw, sh));
  const c = document.createElement("canvas");
  c.width = Math.max(1, Math.round(sw * k)); c.height = Math.max(1, Math.round(sh * k));
  c.getContext("2d")!.drawImage(bmp, bmp.width * x, bmp.height * y, sw, sh, 0, 0, c.width, c.height);
  return new Promise((res) => c.toBlob((b) => res(b!), "image/jpeg", 0.9));
}

export const dataUrl = (b: Blob) => new Promise<string>((r) => { const f = new FileReader(); f.onloadend = () => r(f.result as string); f.readAsDataURL(b); });

async function call(mode: RunMode, schema: object, prompt: string, img: Blob, o: Opts): Promise<{ json: any; source: Source }> {
  const parts = [prompt, { type: "inlineData" as const, inlineData: { data: (await dataUrl(img)).split(",")[1], mimeType: "image/jpeg" } }];
  const go = async (thinking: boolean) => {
    const r = await createModel(mode, schema, { ...o, thinking }).generateContentStream(parts);
    let text = "", thought = "";
    for await (const c of r.stream) {
      const t = c.thoughtSummary?.(); if (t) o.onThought?.((thought += t));
      text += c.text(); o.onText?.(text);
    }
    const fin = await r.response;
    return { json: JSON.parse(text || fin.text()), source: (fin.inferenceSource === "on_device" ? "on-device" : "cloud") as Source };
  };
  try { return await go(o.thinking); }
  catch (e) { if (o.thinking) return go(false); throw e; } // some cloud models reject thinking config
}

const n = (x: unknown) => (x === null || x === undefined || x === "" || isNaN(Number(x)) ? null : Number(x));

function toDoc(raw: any, source: Source, tpl: Template | null): Doc {
  const lines: Line[] = (raw.lines ?? []).map((l: any) => ({
    itemCode: l.itemCode ?? "", itemName: l.itemName ?? "", unit: l.unit ?? "",
    quantity: n(l.quantity), unitPrice: n(l.unitPrice), lineTotal: n(l.lineTotal),
    lineType: l.lineType === "return" ? "return" : "sale",
  }));
  const d: Doc = {
    id: crypto.randomUUID(), supplier: raw.supplier || tpl?.supplier || "", docType: raw.documentType ?? "purchase",
    invoiceNumber: raw.invoiceNumber ?? "", date: raw.date ?? "", currency: raw.currency === "USD" ? "USD" : "IQD",
    total: n(raw.total), previousBalance: n(raw.previousBalance), remainingBalance: n(raw.remainingBalance),
    lines, inferenceSource: source, needsReview: false, createdAt: Date.now(),
  };
  d.needsReview = validate(d);
  return d;
}

/** Runs one model call on one crop, reporting the stage and which engine (on-device/cloud) answered. */
function parter(mode: RunMode, bmp: ImageBitmap, o: Opts, sources: Source[], max = 1600) {
  return async (label: string, schema: object, prompt: string, rect?: Rect) => {
    o.onStage?.(label); o.onText?.("");
    const t0 = performance.now();
    const r = await call(mode, schema, prompt, await crop(bmp, rect, max), o);
    sources.push(r.source); o.onDone?.(label, r.source, performance.now() - t0);
    return r.json;
  };
}

async function run(mode: RunMode, bmp: ImageBitmap, tpl: Template | null, o: Opts): Promise<{ doc: Doc; raw: any }> {
  const sources: Source[] = [];
  const part = parter(mode, bmp, o, sources);
  const R = tpl?.regions ?? {};
  let raw: any = {};
  if (!tpl || !(R.header || R.table || R.footer)) raw = await part("Reading page", S.full, prompts.full(tpl));
  else {
    if (R.header) Object.assign(raw, await part("Reading header", S.header, prompts.header(tpl), R.header));
    if (R.table) {
      let rows: Line[] = [];
      const rects = stripRects(R.table, tpl.strips);
      for (const [i, rect] of rects.entries()) {
        const j = await part(`Reading rows (slice ${i + 1}/${rects.length})`, S.table, prompts.table(tpl), rect);
        rows = mergeStrip(rows, j.lines ?? []);
      }
      raw.lines = rows;
    }
    if (R.footer) Object.assign(raw, await part("Reading totals", S.footer, prompts.footer(tpl), R.footer));
  }
  return { doc: toDoc(raw, sources.every((s) => s === "on-device") ? "on-device" : "cloud", tpl), raw };
}

/** Uses an enum-constrained answer to pick which saved template matches the page. */
export async function detect(bmp: ImageBitmap, tpls: Template[], o: Opts): Promise<Template | null> {
  const names = tpls.map((t) => t.supplier);
  const json = await parter(o.mode, bmp, o, [], 1024)("Recognizing supplier", obj({ supplier: { type: "string", enum: [...names, "none"] } }),
    `${BASE}\nWhich of these suppliers issued this document? Use the logo and header. Answer "none" if unsure: ${names.join(", ")}`);
  return tpls.find((t) => t.supplier === json.supplier) ?? null;
}

export interface ScanResult { doc: Doc; raw: string; escalated: boolean; stages: Stage[] }

/** Smart routing: if the on-device result fails the math check, re-read once in the cloud with a stronger model. */
export async function scan(bmp: ImageBitmap, tpl: Template | null, o: Opts): Promise<ScanResult> {
  const stages: Stage[] = [];
  let prefix = "";
  const oo: Opts = { ...o, onDone: (label, source, ms) => { stages.push({ name: prefix + label, ms, source }); o.onDone?.(label, source, ms); } };
  const first = await run(o.mode, bmp, tpl, oo);
  stages.push({ name: "Math check", ms: 0, ok: !first.doc.needsReview });
  if (first.doc.needsReview) {
    o.onStage?.("Escalating to cloud…"); prefix = "Re-read in cloud: ";
    // Hydrogen first; if this project can't use it, the fallback model with high thinking.
    for (const cloudModel of [ESCALATE_MODEL, o.cloudModel]) {
      try {
        const second = await run("cloud-only", bmp, tpl, { ...oo, cloudModel, high: true, thinking: false });
        return { doc: second.doc, raw: JSON.stringify(second.raw), escalated: true, stages };
      } catch (e) { console.warn("escalation failed on", cloudModel, e); }
    }
  }
  return { doc: first.doc, raw: JSON.stringify(first.raw), escalated: false, stages };
}

// ---- Transcription: dump the receipt as printed, with its own labels and columns.
const kvSchema = { type: "array", items: obj({ label: str, value: str }) };
const T = {
  full: obj({ headerFields: kvSchema, columns: { type: "array", items: str }, rows: { type: "array", items: { type: "array", items: str } }, footerFields: kvSchema }),
  header: obj({ headerFields: kvSchema }),
  table: obj({ columns: { type: "array", items: str }, rows: { type: "array", items: { type: "array", items: str } } }),
  footer: obj({ footerFields: kvSchema }),
};
const TB = `Transcribe this invoice exactly as printed: same language, wording, labels and order. Do not rename, translate, reorder, merge, summarize or skip anything; Arabic text stays Arabic. Convert Eastern Arabic digits (٠١٢٣٤٥٦٧٨٩) to plain Western digits, copy every digit exactly and keep separators and decimals as printed. Use "" for an empty cell and never guess. انسخ الفاتورة كما هي دون تغيير أسماء الأعمدة أو ترتيبها.`;
const tp = {
  full: (t: Template | null) => `${TB}\nReturn: headerFields (every label/value pair above the table, in order), columns (the table's column headers exactly as printed, in reading order: right to left for Arabic), rows (every table row, one cell per column), footerFields (every label/value pair below the table, in order).${notes(t)}`,
  header: (t: Template) => `${TB}\nThis image is the header area. Return headerFields: every label/value pair, in order.${notes(t)}`,
  table: (t: Template, cols: string[]) => `${TB}\nThis image shows part of the table. ${cols.length ? `The columns are, in reading order: ${cols.join(" | ")}. Return only rows, with exactly one cell per column in that order.` : "Return columns (the column headers exactly as printed, in reading order: right to left for Arabic) and every row with exactly one cell per column."} Skip rows cut off by the image edge.${notes(t)}`,
  footer: (t: Template) => `${TB}\nThis image is the footer area. Return footerFields: every label/value pair, in order.${notes(t)}`,
};
const kv = (a: unknown): KV[] => (Array.isArray(a) ? a : []).map((x: any) => ({ label: String(x?.label ?? ""), value: String(x?.value ?? "") }));
const cellRows = (a: unknown): string[][] => (Array.isArray(a) ? a : []).map((r) => (Array.isArray(r) ? r.map((c) => String(c ?? "")) : []));
const fit = (r: string[], n: number) => Array.from({ length: n }, (_, i) => r[i] ?? "");

async function runTranscript(mode: RunMode, bmp: ImageBitmap, tpl: Template | null, o: Opts): Promise<Transcript> {
  const sources: Source[] = [], part = parter(mode, bmp, o, sources), R = tpl?.regions ?? {};
  let headerFields: KV[] = [], footerFields: KV[] = [], columns: string[] = [], rows: string[][] = [];
  if (!tpl || !(R.header || R.table || R.footer)) {
    const j = await part("Reading page", T.full, tp.full(tpl));
    headerFields = kv(j.headerFields); footerFields = kv(j.footerFields); rows = cellRows(j.rows);
    columns = (j.columns ?? []).map(String);
  } else {
    if (R.header) headerFields = kv((await part("Reading header", T.header, tp.header(tpl), R.header)).headerFields);
    if (R.table) {
      const rects = stripRects(R.table, tpl.strips);
      for (const [i, rect] of rects.entries()) {
        const j = await part(`Reading rows (slice ${i + 1}/${rects.length})`, T.table, tp.table(tpl, columns), rect);
        if (!columns.length) columns = (j.columns ?? []).map(String);
        rows = mergeRows(rows, cellRows(j.rows));
      }
    }
    if (R.footer) footerFields = kv((await part("Reading totals", T.footer, tp.footer(tpl), R.footer)).footerFields);
  }
  const width = Math.max(columns.length, ...rows.map((r) => r.length), 0);
  columns = fit(columns, width);
  return { id: crypto.randomUUID(), headerFields, columns, rows: rows.map((r) => fit(r, width)), footerFields,
    inferenceSource: sources.every((s) => s === "on-device") ? "on-device" : "cloud", createdAt: Date.now() };
}

/** Transcribe; an empty on-device result escalates once to the cloud. */
export async function transcribe(bmp: ImageBitmap, tpl: Template | null, o: Opts): Promise<{ t: Transcript; escalated: boolean }> {
  const t = await runTranscript(o.mode, bmp, tpl, o);
  if (t.inferenceSource === "on-device" && t.rows.length === 0) {
    try { o.onStage?.("Escalating to cloud…"); return { t: await runTranscript("cloud-only", bmp, tpl, o), escalated: true }; }
    catch { /* keep on-device result */ }
  }
  return { t, escalated: false };
}
