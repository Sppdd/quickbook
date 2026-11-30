// Docs data: upload (page previews stored for the viewer), Genkit callables, and live document lists.
import { collection, doc, getDocs, onSnapshot, orderBy, query, setDoc, writeBatch } from "firebase/firestore";
import { httpsCallable } from "firebase/functions";
import * as pdfjs from "pdfjs-dist";
import { db, functions } from "./firebase";
import { prepare } from "./prep";
import { roomId } from "./room";

pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).href;

export interface DocBlock { id: string; type: string; markdown: string; table?: { columns: string[]; rows: { cells: string[] }[] }; bbox?: number[]; confidence?: number }
export interface Parsed { title: string; language: string; summary: string; pages: { page: number; blocks: DocBlock[] }[] }
export interface DocMeta {
  id: string; name: string; mimeType: string; status: "uploading" | "parsing" | "indexed" | "error"; createdAt: number;
  title?: string; summary?: string; pages?: number; blocks?: number; chunkCount?: number; error?: string;
  parseJson?: string; chunksJson?: string; timings?: { parseMs: number; indexMs: number }; previewPages?: number;
}
export interface Citation { chunkId: string; docId: string; source: "document" | "invoice"; name: string; page: number; quote: string; scanId: string | null; blockIds: string[] }
export interface Answer { answer: string; citations: Citation[]; confidence: string; notFound: boolean; followUps: string[]; retrieved: number; ms: number }

export const parseDocument = httpsCallable<{ roomId: string; docId: string; name: string; mimeType: string; dataBase64: string }, { title: string; pages: number; chunks: number }>(functions, "parseDocument", { timeout: 300_000 });
export const askDocs = httpsCallable<{ roomId: string; question: string; history: { q: string; a: string }[] }, Answer>(functions, "askDocs", { timeout: 120_000 });
export const reindexRoom = httpsCallable<{ roomId: string }, { invoices: number }>(functions, "reindexRoom", { timeout: 300_000 });

const docsCol = () => collection(db, "rooms", roomId, "documents");
export const watchDocs = (cb: (d: DocMeta[]) => void) => onSnapshot(query(docsCol(), orderBy("createdAt", "desc")), (q) => cb(q.docs.map((d) => d.data() as DocMeta)));
export const watchDoc = (id: string, cb: (d: DocMeta | undefined) => void) => onSnapshot(doc(docsCol(), id), (d) => cb(d.data() as DocMeta | undefined));
export async function pageImages(id: string): Promise<string[]> {
  const q = await getDocs(collection(db, "rooms", roomId, "docPages"));
  return q.docs.filter((d) => d.id.startsWith(id + "_")).sort((a, b) => a.data().page - b.data().page).map((d) => d.data().jpeg as string);
}
export async function deleteDocument(id: string) {
  const b = writeBatch(db);
  b.delete(doc(docsCol(), id));
  (await getDocs(collection(db, "rooms", roomId, "docPages"))).docs.filter((d) => d.id.startsWith(id + "_")).forEach((d) => b.delete(d.ref));
  await b.commit(); // its search chunks are removed by the next re-index; they also stop being cited once the doc is gone
}

const toB64 = (blob: Blob) => new Promise<string>((r) => { const f = new FileReader(); f.onloadend = () => r(String(f.result).split(",")[1]); f.readAsDataURL(blob); });

/** Render PDF pages to JPEGs (pdf.js) for the viewer; at most `max` pages, 1200 px wide. */
async function pdfPages(file: Blob, max = 12): Promise<string[]> {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  const out: string[] = [];
  for (let i = 1; i <= Math.min(pdf.numPages, max); i++) {
    const page = await pdf.getPage(i), v1 = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: 1200 / v1.width });
    const c = document.createElement("canvas"); c.width = viewport.width; c.height = viewport.height;
    await page.render({ canvas: c, canvasContext: c.getContext("2d")!, viewport }).promise;
    let q = 0.75, url = c.toDataURL("image/jpeg", q);
    while (url.length > 850_000 && q > 0.35) url = c.toDataURL("image/jpeg", (q -= 0.1));
    out.push(url);
  }
  return out;
}

/** Store page previews, then ask the Genkit flow to parse, chunk and index the file. */
export async function uploadDocument(file: File, onStatus: (s: string) => void) {
  const id = crypto.randomUUID(), isPdf = file.type === "application/pdf";
  if (!isPdf && !file.type.startsWith("image/")) throw new Error("Use a PDF or an image.");
  if (file.size > 7_000_000) throw new Error("File is larger than 7 MB.");
  await setDoc(doc(docsCol(), id), { id, name: file.name, mimeType: isPdf ? "application/pdf" : "image/jpeg", status: "uploading", createdAt: Date.now() });
  onStatus("Preparing pages…");
  let pages: string[], data: string, mimeType: string;
  if (isPdf) { pages = await pdfPages(file); data = await toB64(file); mimeType = "application/pdf"; }
  else { const p = await prepare(file); pages = [p.jpeg]; data = p.jpeg.split(",")[1]; mimeType = "image/jpeg"; }
  const b = writeBatch(db);
  pages.forEach((jpeg, i) => b.set(doc(db, "rooms", roomId, "docPages", `${id}_${i + 1}`), { page: i + 1, jpeg }));
  b.set(doc(docsCol(), id), { previewPages: pages.length }, { merge: true });
  await b.commit();
  onStatus("Parsing with Genkit…");
  return (await parseDocument({ roomId, docId: id, name: file.name, mimeType, dataBase64: data })).data;
}

/** Blocks → Markdown for the whole document (tables as Markdown tables). */
export function toMarkdown(p: Parsed): string {
  const table = (t: NonNullable<DocBlock["table"]>) => [`| ${t.columns.join(" | ")} |`, `|${t.columns.map(() => "---").join("|")}|`, ...t.rows.map((r) => `| ${r.cells.join(" | ")} |`)].join("\n");
  return p.pages.map((pg) => `<!-- page ${pg.page} -->\n` + pg.blocks.map((b) => (b.type === "table" && b.table ? table(b.table) : b.markdown)).join("\n\n")).join("\n\n");
}
export const indexInvoice = httpsCallable<{ roomId: string; invoiceId: string }, { chunks: number }>(functions, "indexInvoiceDoc", { timeout: 120_000 });
/** Fire-and-forget: keep the RAG index in step with approved invoices. */
export const syncInvoice = (invoiceId: string) => indexInvoice({ roomId, invoiceId }).catch((e) => console.warn("invoice index failed", e));
