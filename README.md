# QuickBook

**Paper and handwritten supplier invoices in, checked data out.**

Small shops in Iraq buy from dozens of suppliers who hand over printed or handwritten Arabic bills. Receipt apps are built for expense reports, and inventory and POS tools expect purchase invoices to be typed in by hand. QuickBook is the front door to those tools: photograph the invoice with your phone, let your laptop read it **privately on-device with Gemini Nano**, fix anything the math check flags beside the photo, and export verified CSV/JSON you can import anywhere.

> Read the invoice on your own device, escalate to the cloud only when the math fails, and never save a number nobody checked.

Built for **#BuildHybridAI 2026** with **Firebase AI Logic hybrid inference** (web).

- Live app: https://quickbook-hybrid.web.app
- License: Apache 2.0

## What it does

| Screen | What you get |
|---|---|
| **Scan** (phone or laptop) | Camera or batch upload (20+ at once). Each photo is resized to 1600 px, contrast-boosted, and checked for blur and darkness. A thumbnail strip shows every scan's status (queued, reading, escalated, verified, needs review, approved) and an **On-device / Cloud** badge. |
| **Check** | Invoice photo beside an editable table. Zoom (70–160%), pan, rotate, magnifier. Rows where qty × price ≠ line total, or lines that don't add up to the invoice total, are amber. Edits re-run the checks live; Undo; Enter jumps to the next flagged cell; Ctrl+Enter approves. Tabs for the table, the list of failed checks, JSON (corrected beside the raw model output) and a CSV preview. A pipeline drawer shows each stage, where it ran and how long it took. Warns before approving a duplicate (same supplier + invoice number, any digit style). |
| **Export** | Approved invoices only, filter by supplier, price changes of 5%+ highlighted, CSV (UTF-8 with BOM for Excel + Arabic) and JSON. |
| **Ask** | "What did I pay Aswar for spotlights last month?" Code finds the approved rows and computes totals and % changes; the model only phrases the answer, with links to the invoices it used. |

Also: phone ↔ laptop pairing with a 6-digit code, alias learning (an item name you correct is used automatically next time), right-to-left Arabic-first layout, installable as a home-screen app, and a Lab tab with per-supplier templates (draw header/table/footer regions) and a "transcribe as printed" mode.

## How the hybrid flow works

```
PHONE                    FIRESTORE rooms/{roomId}/…               LAPTOP (Chrome + Gemini Nano)
capture, prepare  ──▶    scans (queued) + scanImages (JPEG)  ──▶  1. read ON-DEVICE (PREFER_ON_DEVICE)
status chips      ◀──    scans (status, source, raw, doc)    ◀──  2. math check in code
                         rooms.heartbeatAt  ◀── every 10 s ──────  3. failed → re-read ONLY_IN_CLOUD with
                                                                      gemini-4-hydrogen, thinking HIGH
If the laptop is silent for 15 s, the phone reads its own scans in the cloud.
```

- Default mode is `InferenceMode.PREFER_ON_DEVICE`. If Nano isn't available (flag off, still downloading, other browser), the SDK falls back to the cloud (`gemini-3.8-flash`) automatically and the UI says why.
- Every response's `inferenceSource` is stored on the scan and shown as a badge, so you always know whether data left the machine.
- **Two-stage reading.** Stage 1 (image call) copies the whole invoice as printed: every header/footer field and the table with its own columns. Stage 2 (a text-only call, cheap enough for Gemini Nano) maps the printed columns to item / qty / price / total, skips sub-total rows, marks returns and fixes item-name spelling against your product list. It never outputs numbers: code copies every number from the raw cells and only fills a single missing value (qty × price = total), marked as "filled". The Raw tab shows the copy and lets you remap a column by hand.
- The model is told to copy numbers exactly as printed and never "fix" them; the app does the math. Without that rule, cloud models silently changed a printed price so the totals would add up.
- Raw model output and the human-corrected invoice are stored side by side.

## Where Firebase AI Logic is called

| File | What |
|---|---|
| [`src/firebase.ts`](src/firebase.ts) | `initializeApp`, **App Check** (debug provider in the dev server only, reCAPTCHA Enterprise in production), `getAI(app, { backend: new GoogleAIBackend() })`, anonymous Auth, Firestore. |
| [`src/extract.ts`](src/extract.ts) | `createModel()`: the one place models are created: `getGenerativeModel(ai, { mode, inCloudParams: { model, generationConfig: { responseMimeType: "application/json", responseJsonSchema, thinkingConfig } }, onDeviceParams: { createOptions, promptOptions: { responseConstraint } } })`. The same JSON Schema drives structured output on both paths. `initDevice()` calls `initializeDeviceModel(progress)` from a user click. `scan()` streams `generateContentStream([prompt, image])`, reads `response.inferenceSource`, and escalates once to `ONLY_IN_CLOUD` with `ESCALATE_MODEL` when the math check fails. `detect()` uses an enum-constrained answer to pick a supplier template. |
| [`src/answer.ts`](src/answer.ts) | Ask: text `generateContent` with `PREFER_ON_DEVICE` for simple lookups, `ONLY_IN_CLOUD` for trend questions or prompts over the on-device budget. On-device is single-turn, so the app keeps its own memory (last 4 Q/A pairs) in the prompt. |
| [`src/worker.ts`](src/worker.ts) | The reader: claims queued scans (Firestore transaction), runs `scan()`, writes the result, applies learned aliases, requeues reads left stuck by a reload. |

Other key files: [`src/validate.ts`](src/validate.ts) (math check), [`src/room.ts`](src/room.ts) (pairing, queue, approve batch, duplicates), [`src/retrieve.ts`](src/retrieve.ts) (Ask retrieval and computed numbers), [`src/prep.ts`](src/prep.ts) (image prep), [`src/screens/`](src/screens), [`firestore.rules`](firestore.rules).

## Setup

```bash
npm install
cp .env.example .env.local   # fill in the Firebase web config
npm run dev
```

1. **Firebase project**: AI Services → AI Logic → Get started → Gemini Developer API (no billing needed for the models used). Register a web app and copy its config into `.env.local`.
2. **Authentication**: enable **Google**, **Email/Password** and **Anonymous** (the "Try it without an account" guest mode). A guest who later creates an account keeps the same room and invoices (account linking). Signing in with the same account on a second device opens the same room with no pairing code.
3. **Firestore**: create a database, then `npx firebase-tools deploy --only firestore:rules`.
4. **App Check (local)**: run the app, copy the debug token from the browser console, register it under App Check → Apps → Manage debug tokens. Optionally put it in `.env.local` as `VITE_APPCHECK_DEBUG_TOKEN`. Never commit it. Production builds never include it.
5. **App Check (hosted)**: create a reCAPTCHA Enterprise key for your hosting domains (not localhost), register it for the web app in App Check, and set `VITE_RECAPTCHA_SITE_KEY`.
6. **On-device**: Chrome desktop 139+, enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, restart, then click the on-device chip in the top bar to download Gemini Nano.
7. **Phone on the same Wi-Fi**: `npm run dev -- --host`, open the Network URL on the phone, choose "This is my phone" and enter the code from **Pair phone** on the laptop.
8. **Deploy**: `npm run build && npx firebase-tools deploy --only hosting`.

`npm test` runs the unit tests (math check, strip merging, duplicate key, Ask retrieval, blur metric).

## Data model (Firestore)

Everything lives under `rooms/{roomId}/…`, so one rule (`isMember`) protects it; devices join a room with a 10-minute code.

`scans` (status, source, stage timings, raw output, parsed doc) · `scanImages` (JPEG as base64, under 1 MiB, read separately) · `invoices` (corrected + raw, verified/flagged row counts) · `products` (canonical name + learned aliases) · `priceHistory` (approved lines only) · `questions` (Ask history).

## Limits

- On-device inference needs Chrome desktop with the flag; phones always use the cloud.
- The on-device model has a 9,216-token limit; dense invoices may fall back to the cloud. Supplier templates (Lab) split the table into strips to help.
- Ask matches suppliers and items by name and simple date phrases (English and Arabic); it does not understand every phrasing.
- The UI layout is right-to-left, but its labels are in English.

## Other platforms

The JSON Schema, prompts and math check are platform-independent. Android (Gemini Nano via AI Logic) and iOS could reuse them as is.
