// QuickBook cloud RAG with Genkit: parse any document into Reducto-style blocks, chunk with layout context,
// embed with Gemini embeddings, store in Firestore vector search, answer questions with citations.
// Invoices read on-device (Firebase AI Logic, in the web app) are indexed here too once approved.
import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore } from "firebase-admin/firestore";
import { onCall, HttpsError, type CallableRequest } from "firebase-functions/https";
import { vertexAI } from "@genkit-ai/google-genai";
import { Document, genkit, z } from "genkit";
import { chunkDocument, invoiceChunk, type Chunk, type Parsed } from "./chunk.js";

initializeApp();
const db = getFirestore();
const ai = genkit({ plugins: [vertexAI({ location: "global" })] });
const MODEL = vertexAI.model("gemini-3.8-flash");
const EMBEDDER = vertexAI.embedder("gemini-embedding-001");
const DIM = 768;
const OPTS = { region: "us-central1", enforceAppCheck: true, timeoutSeconds: 300, memory: "1GiB" as const };
// Plain onCall (App Check enforced) around each Genkit flow; the caller's auth is passed into the flow's context.
// shortcut: onCallGenkit needs logging/monitoring/trace IAM roles this lab account can't grant; switch back when it can.
const callable = <I, O>(flow: (input: I, opts: { context: Record<string, unknown> }) => Promise<O>) =>
  onCall(OPTS, (req: CallableRequest<I>) => {
    if (!req.auth) throw new HttpsError("unauthenticated", "Sign in first.");
    return flow(req.data, { context: { auth: { uid: req.auth.uid, token: req.auth.token } } });
  });

// ---------- access ----------
async function member(roomId: string) {
  const auth = ai.currentContext()?.auth as { uid?: string; token?: { uid?: string; sub?: string } } | undefined;
  const uid = auth?.uid ?? auth?.token?.uid ?? auth?.token?.sub;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in first.");
  if (!roomId || !(await db.doc(`rooms/${roomId}/members/${uid}`).get()).exists) throw new HttpsError("permission-denied", "Not a member of this room.");
  return uid;
}

// ---------- schemas ----------
const BlockSchema = z.object({
  id: z.string().describe("b<page>-<n>, unique"),
  type: z.enum(["heading", "paragraph", "table", "key_value", "list", "figure", "signature"]),
  markdown: z.string().describe("the block's content as Markdown, exactly as written (same language; Eastern Arabic digits converted to Western)"),
  table: z.object({ columns: z.array(z.string()), rows: z.array(z.object({ cells: z.array(z.string()) })) }).optional().describe("only for type=table"),
  bbox: z.array(z.number()).describe("[x, y, width, height] as fractions 0-1 of the page, approximate"),
  confidence: z.number().describe("0-1, how sure the text is read correctly"),
});
const ParsedSchema = z.object({
  title: z.string(), language: z.string().describe("ISO code, e.g. ar or en"), summary: z.string().describe("2 sentences"),
  pages: z.array(z.object({ page: z.number(), blocks: z.array(BlockSchema) })),
});
const AnswerSchema = z.object({
  answer: z.string().describe("Markdown. Every fact followed by its source ref like [c2]."),
  citations: z.array(z.object({ ref: z.string().describe("a source ref such as c2"), quote: z.string().describe("the exact supporting text, short") })),
  confidence: z.enum(["high", "medium", "low"]),
  notFound: z.boolean().describe("true when the sources do not contain the answer"),
  followUps: z.array(z.string()).describe("up to 3 short follow-up questions"),
});

// ---------- indexing ----------
const embed = async (texts: string[]) =>
  (await ai.embedMany({ embedder: EMBEDDER, content: texts, options: { outputDimensionality: DIM } })).map((e) => e.embedding);

async function replaceChunks(roomId: string, docId: string, source: "document" | "invoice", name: string, chunks: (Chunk & { scanId?: string })[]) {
  const old = await db.collection("ragChunks").where("roomId", "==", roomId).where("docId", "==", docId).get();
  const vecs = chunks.length ? await embed(chunks.map((c) => `${name}\n${c.text}`)) : [];
  // Firestore batches cap at 500 writes; documents here stay well under that.
  const b = db.batch();
  old.forEach((d) => b.delete(d.ref));
  chunks.forEach((c, i) => b.set(db.collection("ragChunks").doc(), {
    roomId, docId, source, name, page: c.page, blockIds: c.blockIds, kind: c.kind, text: c.text, scanId: c.scanId ?? null,
    embedding: FieldValue.vector(vecs[i]), createdAt: Date.now(),
  }));
  await b.commit();
  return chunks.length;
}

const PARSE_PROMPT = `Parse this document into structured blocks, like a professional document parser.
- Read every page in reading order (right-to-left for Arabic). Do not translate, summarize or skip anything inside blocks.
- Block types: heading, paragraph, table (fill table.columns and table.rows; one row per printed row, one cell per column), key_value (label: value pairs, written as "**label:** value" lines), list, figure (describe briefly), signature.
- Copy numbers exactly as printed; convert Eastern Arabic digits to Western digits. Never correct or recompute values.
- bbox: approximate position of the block on its page as fractions of width/height.
- confidence: lower it for handwriting, blur or cut-off text.`;

export const parseDocumentFlow = ai.defineFlow({
  name: "parseDocument",
  inputSchema: z.object({ roomId: z.string(), docId: z.string(), name: z.string(), mimeType: z.string(), dataBase64: z.string() }),
  outputSchema: z.object({ title: z.string(), pages: z.number(), chunks: z.number() }),
}, async ({ roomId, docId, name, mimeType, dataBase64 }) => {
  const uid = await member(roomId);
  if (!/^(application\/pdf|image\/(jpeg|png|webp))$/.test(mimeType)) throw new HttpsError("invalid-argument", "Use a PDF, JPEG or PNG.");
  if (dataBase64.length > 9_500_000) throw new HttpsError("invalid-argument", "File is too large (max about 7 MB).");
  const ref = db.doc(`rooms/${roomId}/documents/${docId}`);
  await ref.set({ id: docId, name, mimeType, status: "parsing", by: uid, createdAt: Date.now() }, { merge: true });
  try {
    const t0 = Date.now();
    const { output } = await ai.generate({
      model: MODEL,
      prompt: [{ media: { url: `data:${mimeType};base64,${dataBase64}`, contentType: mimeType } }, { text: PARSE_PROMPT }],
      output: { schema: ParsedSchema },
      config: { temperature: 0 },
    });
    if (!output) throw new Error("The model returned no parse.");
    const parsed = output as Parsed, parseMs = Date.now() - t0;
    const chunks = chunkDocument(parsed);
    const t1 = Date.now();
    const n = await replaceChunks(roomId, docId, "document", name, chunks);
    await ref.set({
      status: "indexed", title: parsed.title, language: parsed.language, summary: parsed.summary, pages: parsed.pages.length,
      blocks: parsed.pages.reduce((a, p) => a + p.blocks.length, 0), chunkCount: n,
      parseJson: JSON.stringify(parsed), chunksJson: JSON.stringify(chunks), timings: { parseMs, indexMs: Date.now() - t1 }, updatedAt: Date.now(),
    }, { merge: true });
    return { title: parsed.title, pages: parsed.pages.length, chunks: n };
  } catch (e) {
    await ref.set({ status: "error", error: (e as Error).message.slice(0, 500), updatedAt: Date.now() }, { merge: true });
    throw new HttpsError("internal", (e as Error).message.slice(0, 300));
  }
});
export const parseDocument = callable(parseDocumentFlow);

async function indexInvoice(roomId: string, id: string, inv: FirebaseFirestore.DocumentData | undefined) {
  if (!inv) return replaceChunks(roomId, id, "invoice", "", []);
  const name = `Invoice ${inv.invoiceNumber || ""} · ${inv.supplier || ""}`.trim();
  return replaceChunks(roomId, id, "invoice", name, [{ text: invoiceChunk(inv as Parameters<typeof invoiceChunk>[0]), page: 1, blockIds: [], kind: "table", scanId: inv.scanId ?? id }]);
}
/** Called by the app after Approve / unapprove / delete: the invoice becomes searchable, or its chunks are removed. */
export const indexInvoiceFlow = ai.defineFlow({ name: "indexInvoice", inputSchema: z.object({ roomId: z.string(), invoiceId: z.string() }), outputSchema: z.object({ chunks: z.number() }) },
  async ({ roomId, invoiceId }) => {
    await member(roomId);
    const snap = await db.doc(`rooms/${roomId}/invoices/${invoiceId}`).get();
    return { chunks: await indexInvoice(roomId, invoiceId, snap.exists ? snap.data() : undefined) };
  });
export const indexInvoiceDoc = callable(indexInvoiceFlow);

export const reindexRoomFlow = ai.defineFlow({ name: "reindexRoom", inputSchema: z.object({ roomId: z.string() }), outputSchema: z.object({ invoices: z.number() }) },
  async ({ roomId }) => {
    await member(roomId);
    const inv = await db.collection(`rooms/${roomId}/invoices`).get();
    for (const d of inv.docs) await indexInvoice(roomId, d.id, d.data());
    return { invoices: inv.size };
  });
export const reindexRoom = callable(reindexRoomFlow);

// ---------- retrieval + answer ----------
export const roomRetriever = ai.defineRetriever(
  { name: "quickbook/roomChunks", configSchema: z.object({ roomId: z.string(), k: z.number().optional() }) },
  async (query, opts) => {
    const [vec] = await embed([query.text]);
    const snap = await db.collection("ragChunks").where("roomId", "==", opts.roomId)
      .findNearest({ vectorField: "embedding", queryVector: vec, limit: opts.k ?? 8, distanceMeasure: "COSINE", distanceResultField: "distance" }).get();
    return {
      documents: snap.docs.map((d) => {
        const x = d.data();
        return Document.fromText(x.text, { chunkId: d.id, docId: x.docId, source: x.source, name: x.name, page: x.page, blockIds: x.blockIds, scanId: x.scanId, distance: x.distance });
      }),
    };
  });

const Citation = z.object({ chunkId: z.string(), docId: z.string(), source: z.string(), name: z.string(), page: z.number(), quote: z.string(), scanId: z.string().nullable(), blockIds: z.array(z.string()) });
export const askDocsFlow = ai.defineFlow({
  name: "askDocs",
  inputSchema: z.object({ roomId: z.string(), question: z.string().min(2).max(500), history: z.array(z.object({ q: z.string(), a: z.string() })).max(4).default([]) }),
  outputSchema: z.object({ answer: z.string(), citations: z.array(Citation), confidence: z.string(), notFound: z.boolean(), followUps: z.array(z.string()), retrieved: z.number(), ms: z.number() }),
}, async ({ roomId, question, history }) => {
  await member(roomId);
  const t0 = Date.now();
  const docs = await ai.retrieve({ retriever: roomRetriever, query: question, options: { roomId, k: 8 } });
  if (!docs.length) return { answer: "There is nothing indexed yet. Add documents in Docs or approve invoices first.", citations: [], confidence: "low", notFound: true, followUps: [], retrieved: 0, ms: Date.now() - t0 };
  const sources = docs.map((d, i) => `[c${i + 1}] ${d.metadata?.name} · page ${d.metadata?.page}\n${d.text}`).join("\n\n");
  const { output } = await ai.generate({
    model: MODEL,
    system: `You answer questions about a shop's documents and approved supplier invoices.
Use ONLY the numbered sources. Cite every fact with its ref, e.g. [c2]. Add up numbers only from values in the sources and show the sum.
If the sources do not contain the answer, set notFound=true and say what is missing. Never guess. Answer in the language of the question.`,
    prompt: `${history.length ? "Conversation so far:\n" + history.map((h) => `Q: ${h.q}\nA: ${h.a}`).join("\n") + "\n\n" : ""}Sources:\n${sources}\n\nQuestion: ${question}`,
    output: { schema: AnswerSchema },
    config: { temperature: 0.1 },
  });
  const out = output!;
  // Keep only citations that point at sources we actually retrieved.
  // Renumber refs so [cN] in the answer = Nth returned citation; drop refs to sources we didn't retrieve.
  const order = new Map<number, number>(), citations: z.infer<typeof Citation>[] = [];
  for (const c of out.citations) {
    const n = Number(c.ref.replace(/\D/g, "")), d = docs[n - 1];
    if (!d || order.has(n)) continue;
    const m = d.metadata ?? {};
    order.set(n, citations.length + 1);
    citations.push({ chunkId: m.chunkId, docId: m.docId, source: m.source, name: m.name, page: m.page ?? 1, quote: c.quote, scanId: m.scanId ?? null, blockIds: m.blockIds ?? [] });
  }
  const answer = out.answer.replace(/\[c(\d+)\]/g, (_, n) => (order.has(+n) ? `[c${order.get(+n)}]` : ""));
  return { answer, citations, confidence: out.confidence, notFound: out.notFound, followUps: out.followUps.slice(0, 3), retrieved: docs.length, ms: Date.now() - t0 };
});
export const askDocs = callable(askDocsFlow);
