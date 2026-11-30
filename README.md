# QuickBook

**Paper and handwritten supplier invoices in, checked data out. Any document in, cited answers out.**

Small shops in Iraq buy from dozens of suppliers who hand over printed or handwritten Arabic bills. Receipt apps are built for expense reports, and inventory and POS tools expect purchase invoices to be typed in by hand. QuickBook is the front door to those tools: photograph the invoice with your phone, let your laptop read it **privately on-device with Gemini Nano**, fix anything the math check flags beside the photo, and export verified CSV/JSON you can import anywhere.

Beyond invoices, QuickBook parses **any document** (supply contracts, statements, price lists) into structured blocks like a document-AI service, indexes them, and lets you **ask questions across your documents and approved invoices**, with every fact cited back to its page or invoice.

> Read the invoice on your own device, escalate to the cloud only when the math fails, and never save a number nobody checked.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic hybrid inference** (web) and **Genkit** (Cloud Functions).

- Live app: https://quickbook-hybrid.web.app
- License: Apache 2.0

## What it does

| Screen | What you get |
|---|---|
| **Scan** (phone or laptop) | Laptop: an **Add invoices** popup with webcam, phone-as-camera (QR code) or file upload (20+ at once). Phone: **Take photo** / **Choose from gallery**, plus a live card showing the laptop session and whether Gemini Nano is ready. Each photo is resized to 1600 px, contrast-boosted, and checked for blur and darkness. A thumbnail strip shows every scan's status and an **On-device / Cloud** badge. |
| **Check** | Invoice photo beside the **As printed** copy: the invoice exactly as read, editable cell by cell, with a dropdown per column saying which field it is. The **Table** is built from it by code. Rows where qty × price ≠ line total, or lines that don't add up to the invoice total, are amber. **Checks** lists every row in order and shows an "All checks passed" screen when done. **Approve**, **Save**, **Reject** (with a reason) and **Delete**. A pipeline drawer shows each stage, where it ran and how long it took. Warns before approving a duplicate (same supplier + invoice number, any digit style). |
| **Export** | Approved invoices only, filter by supplier, price changes of 5%+ highlighted. **CSV** (one row per item, UTF-8 with BOM for Excel + Arabic), **As printed CSV** (each invoice with its own columns) and **JSON**. |
| **Docs** | Upload any PDF or photo. It is parsed into blocks (heading, paragraph, table, key-value, list, figure, signature) with page, position and confidence, chunked and indexed. The viewer shows the page with a labelled box over each block, plus **Blocks**, **Markdown**, **JSON** and **Chunks** tabs. |
| **Ask** | Questions across documents and approved invoices, in English or Arabic: "What are the payment terms?", "Did I pay more than the contract price for spotlights?". Every fact has a numbered citation that opens the exact page and block, or the invoice. Shows confidence, suggested follow-ups, and says "Not in your documents" instead of guessing. |

Also: sign-in with Google, email/password or as a guest (a guest can later save to an account); the same account on a second device opens the same room with no code; alias learning (an item name you correct is used automatically next time); right-to-left Arabic-first layout; installable as a home-screen app; and a Lab tab with per-supplier templates and a "transcribe as printed" mode.

## How the hybrid invoice flow works

```
PHONE                    FIRESTORE rooms/{roomId}/…               LAPTOP (Chrome + Gemini Nano)
capture, prepare  ──▶    scans (queued) + scanImages (JPEG)  ──▶  1. copy as printed (image, ON-DEVICE first)
status chips      ◀──    scans (status, source, raw, doc)    ◀──  2. map columns & fix names (text only)
                         presence (every 10 s)  ◀────────────────  3. math check in code
                                                                   4. failed → steps 1–2 again ONLY_IN_CLOUD with
                                                                      gemini-4-hydrogen, thinking HIGH
If the laptop is silent for 15 s, the phone reads its own scans in the cloud.
```

- Default mode is `InferenceMode.PREFER_ON_DEVICE`. If Nano isn't available (flag off, still downloading, other browser), the SDK falls back to the cloud (`gemini-3.8-flash`) automatically and the UI says why.
- Every response's `inferenceSource` is stored on the scan and shown as a badge, so you always know whether data left the machine.
- **Two-stage reading.** Stage 1 (image call) copies the whole invoice as printed: every header/footer field and the table with its own columns. Stage 2 (a text-only call, cheap enough for Gemini Nano) maps the printed columns to item / qty / price / total, skips sub-total rows, marks returns and fixes item-name spelling against your product list. It never outputs numbers: code copies every number from the raw cells and only fills a single missing value (qty × price = total), marked as "filled".
- The model is told to copy numbers exactly as printed and never "fix" them; the app does the math. Without that rule, cloud models silently changed a printed price so the totals would add up.
- The raw "as printed" copy and the corrected invoice are stored side by side.

## How Docs and RAG work (Genkit, like Reducto)

```
BROWSER                                   CLOUD FUNCTIONS (Genkit flows)                    FIRESTORE
PDF/photo ─▶ pdf.js page previews ──────────────────────────────────────────────────────▶  rooms/{r}/docPages
          └─▶ parseDocument ──▶ Gemini 3.8 Flash reads the file ─▶ blocks (type, page,      rooms/{r}/documents
                               bbox, confidence) ─▶ layout-aware chunks ─▶                  (parse JSON, chunks)
                               gemini-embedding-001 (768 dims) ──────────────────────────▶  ragChunks + vector index
Approve invoice ─▶ indexInvoiceDoc ─▶ header + lines as a Markdown table ─▶ embed ─────▶  ragChunks
Ask ─▶ askDocs ─▶ retriever (findNearest, filtered by room, k = 8) ─▶ Gemini, structured answer
                  { answer, citations[], confidence, notFound, followUps[] } ─▶ cited answer in the app
```

- **Parsing.** Gemini reads PDFs natively (all pages) and photos, and returns a strict schema: title, language, summary, and per page a list of blocks with `type`, `markdown`, `table { columns, rows }`, `bbox [x, y, w, h]` (0–1, approximate) and `confidence`. Numbers are copied as printed; Eastern Arabic digits become Western digits.
- **Chunking** ([`functions/src/chunk.ts`](functions/src/chunk.ts), unit-tested): a heading starts a section and is prefixed to the chunks under it; paragraphs merge up to ~900 characters within a page; **each table is its own chunk** as Markdown (long tables split every 25 rows with the header repeated); key-value blocks are grouped. Each chunk keeps its page and block ids, which is how citations open the right block.
- **Index.** Firestore vector search (`ragChunks`, composite index on `roomId` + 768-dim `embedding`, cosine). Only Cloud Functions can read or write it.
- **Answers.** The model may use only the retrieved sources, must cite every fact (`[c2]`), and sets `notFound` instead of guessing. The server keeps only citations that point at chunks it actually retrieved and renumbers them to match the list shown.
- **Security.** Every flow requires App Check and a signed-in user, and checks the caller is a member of the room before touching data.
- **On-device later.** Gemini Nano in Chrome accepts only JPEG and PNG (`ChromeAdapterImpl.SUPPORTED_MIME_TYPES` in `@firebase/ai`), so on-device parsing must work from rendered page images; the pdf.js page rendering in the Docs upload is the start of that. Genkit itself runs only on the server.

## Where Firebase AI Logic is called (on-device + cloud, in the browser)

| File | What |
|---|---|
| [`src/firebase.ts`](src/firebase.ts) | `initializeApp`, **App Check** (debug provider in the dev server only, reCAPTCHA Enterprise in production), `getAI(app, { backend: new GoogleAIBackend() })`, Auth, Firestore, `getFunctions`. |
| [`src/extract.ts`](src/extract.ts) | `createModel()`: the one place models are created: `getGenerativeModel(ai, { mode, inCloudParams: { model, generationConfig: { responseMimeType: "application/json", responseJsonSchema, thinkingConfig } }, onDeviceParams: { createOptions, promptOptions: { responseConstraint } } })`. The same JSON Schema drives structured output on both paths. `initDevice()` calls `initializeDeviceModel(progress)` from a user click. `scan()` runs the two stages (`runTranscript()` image call, `planFor()` text call) with `generateContentStream`, reads `response.inferenceSource`, and escalates once to `ONLY_IN_CLOUD` with `ESCALATE_MODEL` when the math check fails. `detect()` uses an enum-constrained answer to pick a supplier template. |
| [`src/worker.ts`](src/worker.ts) | The reader: claims queued scans (Firestore transaction), runs `scan()`, writes the result, applies learned aliases, requeues reads left stuck by a reload. |

## Where Genkit is used (Cloud Functions)

| File | What |
|---|---|
| [`functions/src/index.ts`](functions/src/index.ts) | `genkit({ plugins: [vertexAI({ location: "global" })] })`. Flows: **`parseDocument`** (file → blocks → chunks → embeddings), **`indexInvoiceDoc`** (an approved invoice → one chunk), **`reindexRoom`** (backfill), **`askDocs`** (retrieve → cited structured answer). A custom retriever `quickbook/roomChunks` embeds the query at 768 dims and runs Firestore `findNearest` filtered by room. Each flow is exposed as an App Check–enforced callable. |
| [`functions/src/chunk.ts`](functions/src/chunk.ts) | Layout-aware chunking and the invoice chunk format. |
| [`src/docs.ts`](src/docs.ts) | Browser side: callable wrappers, upload (pdf.js page previews), live document lists, Markdown export. |

Other key files: [`src/structure.ts`](src/structure.ts) (raw table → invoice lines, gap fill), [`src/validate.ts`](src/validate.ts) (math check), [`src/room.ts`](src/room.ts) (pairing, presence, queue, approve batch, duplicates), [`src/prep.ts`](src/prep.ts) (image prep), [`src/capture.ts`](src/capture.ts) (webcam / phone QR / upload), [`src/screens/`](src/screens), [`firestore.rules`](firestore.rules), [`firestore.indexes.json`](firestore.indexes.json).

## Setup

```bash
npm install
cp .env.example .env.local   # fill in the Firebase web config
npm run dev
```

1. **Firebase project**: AI Services → AI Logic → Get started → Gemini Developer API. Register a web app and copy its config into `.env.local`.
2. **Authentication**: enable **Google**, **Email/Password** and **Anonymous** (the "Try it without an account" guest mode). A guest who later creates an account keeps the same room and invoices (account linking).
3. **Firestore**: create a database, then `npx firebase-tools deploy --only firestore:rules,firestore:indexes` (the vector index takes a few minutes to build).
4. **App Check (local)**: run the app, copy the debug token from the browser console, register it under App Check → Apps → Manage debug tokens. Optionally put it in `.env.local` as `VITE_APPCHECK_DEBUG_TOKEN`. Never commit it. Production builds never include it.
5. **App Check (hosted)**: create a reCAPTCHA Enterprise key for your hosting domains (not localhost), register it for the web app in App Check, and set `VITE_RECAPTCHA_SITE_KEY`.
6. **Genkit functions** (Blaze plan): enable the Vertex AI API (`aiplatform.googleapis.com`), then
   ```bash
   cd functions && npm install && cd ..
   npx firebase-tools deploy --only functions
   ```
   For local runs, `cd functions && npm run genkit:ui` opens the Genkit Developer UI with the flows and the retriever (uses your Application Default Credentials).
7. **On-device**: Chrome desktop 139+, enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, restart, then click the on-device chip to download Gemini Nano.
8. **Phone**: open the hosted URL and sign in with the same account, or scan the QR code from **Add invoices → Use your phone**. For local testing on the same Wi-Fi, run `npm run dev -- --host` and open the Network URL.
9. **Deploy the web app**: `npm run build && npx firebase-tools deploy --only hosting`.

`npm test` runs the unit tests (math check, raw-table structuring and gap fill, strip merging, duplicate key, blur metric, RAG chunking).

## Data model (Firestore)

Room data lives under `rooms/{roomId}/…`, so one rule (`isMember`) protects it; devices join with the same account or a 10-minute code.

`scans` (status, source, stage timings, as-printed copy, parsed doc) · `scanImages` (JPEG as base64, under 1 MiB) · `invoices` (corrected + raw, verified/flagged row counts) · `products` (canonical name + learned aliases) · `priceHistory` (approved lines only) · `documents` (parse JSON, chunks, timings) · `docPages` (page previews) · `questions` (Ask history with citations) · `presence` (live devices).

Top level: `ragChunks` (text, page, block ids, 768-dim embedding; functions only) · `users/{uid}` (an account's room) · `codes/{code}` (pairing codes).

## Limits

- On-device invoice reading needs Chrome desktop with the flag; phones send photos to the laptop, or read in the cloud when it's away.
- The on-device model has a 9,216-token limit; dense invoices may fall back to the cloud. Supplier templates (Lab) split the table into strips to help.
- Docs and Ask run in the cloud (Genkit). Files up to 7 MB; page previews are stored for up to 12 PDF pages. Files themselves are not stored.
- Block positions (`bbox`) are the model's estimate, not OCR coordinates.
- The UI layout is right-to-left, but its labels are in English.

## Other platforms

The JSON Schemas, prompts, math check and chunker are platform-independent. Android (Gemini Nano via AI Logic) and iOS could reuse them, and the Genkit flows are plain callables any client can use.
