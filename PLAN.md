# Receipt Tracker v2: build plan

Written Mon 30 Nov 2026, 17:12 Baghdad. Deadline is 01:00, so about 7.5 hours of work plus 30 minutes of slack.

This plan wraps the extraction that already works and does not rewrite it. All model facts below come from the Firebase AI Logic docs pasted on 30 Nov: the models page, the hybrid web get-started page, the configuration options page, the structured output page, and the JS reference.

---

## 1. Decisions taken from the docs

| Topic | Decision | Why (doc fact) |
|---|---|---|
| Default mode | `InferenceMode.PREFER_ON_DEVICE` | Hybrid docs. If Nano is missing or still downloading, the call falls back to the cloud with no extra code. |
| Fallback cloud model | `gemini-3.8-flash` | Stable, no billing needed, "frontier-class". The SDK default `gemini-3.5-flash-lite` is weaker on handwriting. |
| Escalation model (math failed) | `gemini-4-hydrogen` with `thinkingConfig: { thinkingLevel: HIGH }` | Newest stable model (12 Nov 2026) that needs no billing. Neon and Carbon need the Blaze plan. Previews are avoided because they get retired. |
| Model names | Read from Remote Config (`model_fallback`, `model_escalate`), with the two names above as in-code defaults | The models page "strongly recommends" this so a retired model can be swapped without a redeploy. It is cheap and cuttable. |
| Which engine answered | Store `response.inferenceSource` (`"on_device"` / `"in_cloud"`) on every scan and answer | Configuration options page. |
| Structured output | Same plain JSON Schema passed as `responseJsonSchema` (cloud) and `responseConstraint` (on-device) | Structured output page. Already done in `extract.ts`. |
| On-device limits | Single turn only, JPEG or PNG only, no tools or thinking, **9,216-token cap** | Hybrid page. Chat must keep its own memory, and strips stay small. |
| Phone | Phones never run on-device: the Prompt API is Chrome **Desktop** 139+ only | Hybrid page. The phone captures; the laptop reads. When the laptop is offline, the phone calls the cloud. |
| App Check | Debug provider **only on localhost**. Hosted build uses a real reCAPTCHA Enterprise site key | Get-started step 4. The current `firebase.ts` sets the debug token unconditionally, so that must change. |
| Chat | Do not use `startChat` for on-device. Build the prompt from the app's own memory (see §6) | On-device "multi-turn chat" is listed as not supported. |
| Count tokens | Do not use. Estimate as `chars / 4` | Hybrid page: count tokens is unreliable for hybrid. |

---

## 2. Architecture

```
PHONE (/#/phone)                    FIRESTORE  rooms/{roomId}/...               LAPTOP (/#/check, Chrome + Nano)
camera → prepare image  ──write──▶  scans {status:"queued"}        ──onSnapshot─▶  read on-device
(1600px, blur/dark check)           scanImages/{scanId} (b64 JPEG)                  math check
                                                                                    fail → gemini-4-hydrogen (escalated)
status chips ◀──onSnapshot──────    scans {status, source, raw}    ◀──write──────   needs_review | (approved by human)
                                    rooms.heartbeatAt  ◀── every 10s ─────────────
if heartbeat > 15s old: phone reads the scan itself, cloud only
```

* **One codebase, hash routes:** `#/scan` (phone capture, also works on the laptop), `#/check/:scanId`, `#/export`, `#/ask`. Keep vanilla TS + Vite. React and Tailwind are not added; the mock's design tokens are copied into CSS variables (§7).
* **Data lives under `rooms/{roomId}/…` subcollections**, not top-level collections. The spec's tables are kept, only nested, so one Firestore rule (`isMember(roomId)`) protects everything.

### Firestore layout

| Path | Fields |
|---|---|
| `rooms/{roomId}` | `ownerUid, code (6 digits), codeExpires, heartbeatAt, createdAt` |
| `rooms/{roomId}/members/{uid}` | `code` (must equal room code at join time), `device: "phone" or "laptop"` |
| `…/scans/{scanId}` | `status: queued, reading, escalated, needs_review, approved, error`, `source: on_device or in_cloud`, `escalated: bool`, `stages: [{name, ms, source, ok}]`, `raw` (model JSON string), `invoiceId?`, `createdAt`, `updatedAt` |
| `…/scanImages/{scanId}` | `jpeg` (base64, **under 900 KB**, checked before write) |
| `…/invoices/{id}` | `supplier, docType, number, date, currency (IQD or USD), total, lines[], raw (model JSON), corrected (final JSON), verifiedRows, flaggedRows, source, escalated, scanId, approvedAt` |
| `…/products/{id}` | `name, aliases[]` (normalised Arabic) |
| `…/priceHistory/{id}` | `productId, supplier, date, unitPrice, currency, invoiceId`. Written **only on approve** |
| `…/questions/{id}` | `q, answer, source, invoiceIds[], status, createdAt` |

### Rules (sketch; the firebase skill's rules author writes the final file)

```
match /rooms/{roomId} {
  allow create: if request.auth != null && request.resource.data.ownerUid == request.auth.uid;
  allow read, update: if isMember(roomId) || resource.data.ownerUid == request.auth.uid;
  match /members/{uid} {
    allow create: if request.auth.uid == uid
      && request.resource.data.code == get(/databases/$(db)/documents/rooms/$(roomId)).data.code
      && request.time < get(...rooms/$(roomId)).data.codeExpires;
  }
  match /{sub}/{id} { allow read, write: if isMember(roomId); }
}
```

The phone finds `roomId` from the code through `codes/{code} → {roomId}`, a readable doc that expires in 10 minutes. Codes are random 6-digit strings. A brute-force guess is limited by the 10-minute expiry, which is acceptable for a hackathon.

---

## 3. What happens to existing files

| File | Change |
|---|---|
| `firebase.ts` | Debug token only when `location.hostname === "localhost"`; real `VITE_RECAPTCHA_SITE_KEY` otherwise. Add `getAuth` + `signInAnonymously`, `getFirestore`, `getRemoteConfig`. |
| `extract.ts` | **Keep.** Add `readInvoice(blob, opts) → { doc, raw, source, escalated, stages }`, a thin wrapper over `scan()` that captures the raw JSON and stage timings (most of this is already emitted through `onDone`). Escalation switches `cloudModel` to the escalation model and adds `thinkingLevel: HIGH`. |
| `validate.ts` | **Keep.** Add `summary(doc) → { verified, flagged, totalOk }` for the trust label and stats row. Add a test. |
| `templates.ts`, `strips.ts` | Keep as is (templates stay in localStorage on the laptop; they are per-device settings). |
| `store.ts` | Replace localStorage with Firestore calls behind the same function names (`saveDoc`, `load`, …). Keep `norm()` for alias matching. |
| `csv.ts` | Keep `download` (BOM). Add `invoiceRows(invoices)` and a JSON download. |
| `main.ts` | Split into `screens/scan.ts`, `screens/check.ts`, `screens/export.ts`, `screens/ask.ts`, `room.ts` (pairing + heartbeat + queue worker). `main.ts` becomes the router. |
| Transcribe mode | Kept as a secondary option in the Check screen (view switcher → "As printed"). It does not feed export, because it has no math check. |

---

## 4. Build order with time boxes (cut list in §8)

| # | Step | Box | Done when |
|---|---|---|---|
| 0 | `git init`, push public GitHub repo, commit current state | 10 m | Repo URL exists |
| 1 | `readInvoice()` wrapper + escalation model + `summary()` + test | 30 m | Unit test passes; a manual scan returns `source`, `raw`, `stages` |
| 2 | **Check screen** (§5): photo pane + editable table + amber rows + live recalc + Approve + Next flagged + stage drawer | 2 h | A local scan can be fixed and approved; raw and corrected are both saved |
| 3 | Anonymous auth, room + pairing code, Firestore queue, laptop worker, heartbeat, rules deployed | 1 h 15 m | Phone upload → laptop reads → status chip updates on the phone |
| 4 | Phone capture: camera input, resize to 1600 px, blur (Laplacian variance) + darkness (mean luma) warning, contrast boost, batch strip with chips | 45 m | 20 photos queued from the phone in one go |
| 5 | Export screen: approved table, supplier filter, price change highlight, CSV (BOM) + JSON | 30 m | Opening the CSV in Excel shows Arabic correctly |
| 6 | Alias learning on approve + trust label on each invoice | 20 m | Renamed item matches on the next scan |
| 7 | Ask your invoices (§6) | 45 m | "What did I pay Aswar last month" answers with source chips |
| 8 | Deploy: `firebase deploy --only hosting,firestore:rules`; register reCAPTCHA Enterprise key for `*.web.app`; App Check enforced; test on a phone + a laptop not signed in as dev | 30 m | Hosted URL scans end-to-end on a clean device |
| 9 | Run 20+ real receipts, README update, screenshots, video, submission text | 45 m | Video uploaded |
| | **Total** | **~7 h 30 m** | |

---

## 5. Check screen spec (layout from the mock, wired to real data)

```
┌ top bar: INV #1234 · Aswar Trading · [Read on-device] / [Escalated to cloud] / [Needs review]   [◀ ▶] [Approve] ┐
│ stats: 11/12 rows verified · 1 flagged · on-device · 4.2 s       view: [Photo+Table] [JSON] [CSV] [As printed] │
├──────────── photo (7/12, sticky) ─────────────┬──────── right pane (5/12) ─────────────────────────────────────┤
│ zoom − 100% + · fit width · rotate · magnifier │ tabs: [Table] [JSON] [Checks]                                  │
│ <img> in a transform wrapper (pan by drag)     │ ● 11 of 12 rows verified        [Next flagged ↵]               │
│ row bands (stretch goal, §8)                   │ editable table, amber rows, mono numbers, undo (Ctrl+Z)        │
├────────────────────────────────────────────────┴────────────────────────────────────────────────────────────────┤
│ batch strip: thumbnails with status chips                                                                       │
│ drawer: [Prepare image 0.3s] [Read on-device 3.1s] [Math check ✓/✗] [Re-read in cloud 5.8s (only if escalated)]│
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

* Zoom changes the image's **real width** (70 to 160 % in 10 % steps), not a CSS scale on the page. The pane scrolls and pans.
* Magnifier: a 160 px circle that follows the pointer and uses `background-image` of the same photo at 2.5×.
* Cell edit: `contenteditable` cells, `input` event → `validate()` → re-tint row and update the header counts. Undo stack holds `{row, field, before}`.
* Keyboard: Tab / Shift+Tab move across cells, Enter jumps to the next flagged cell, Ctrl+Enter approves.
* Approve writes `invoices/{id}` (raw + corrected + counts), `priceHistory` rows, alias updates, and `scans.status = approved` in one `writeBatch`.
* Phone width: the photo stacks on top (max 45 vh) and the table sits below.
* Copy-JSON and Re-run buttons are real: Re-run calls `readInvoice` with cloud only.

---

## 6. Ask your invoices

1. The question is typed on the laptop, or on the phone, where it is written to `questions` with `status: "pending"`.
2. **Code finds the rows**: match supplier names and item aliases from `products` with `norm()`, parse date words (`last month`, `this week`, `الشهر الماضي`), then compute totals, averages and % change in JS.
3. The prompt holds: the rules, the last 4 Q/A pairs from `questions`, compact JSON (≤ 40 rows plus computed numbers), and the question. Budget ≤ 6,000 tokens (`chars / 4`), well below 9,216.
4. Lookups use `PREFER_ON_DEVICE`. Trend questions ("raised prices most", "compare") or an over-budget prompt use `ONLY_IN_CLOUD` with `gemini-3.8-flash`.
5. Phone question: the laptop's worker answers if the heartbeat is fresh (under 15 s). Otherwise the phone calls the cloud model itself after 15 s.
6. Answer rules in the prompt: use only the supplied data, say "not in your approved invoices" when the answer is missing, and never invent numbers. The UI shows the engine badge and the invoices used as source chips that open `#/check/:scanId`.

---

## 7. Visual design (from the Reducto mock: copy structure, drop content)

* **Copy:** a 7/12 + 5/12 split, rounded `0.5rem` cards on a near-black warm surface (`#161312`, `#1e1b1a`, `#231f1e`, `#2d2928`), small mono labels, a stats row, a view switcher pill, floating labels on photo boxes, a stage drawer with latency bars, and a thumbnail strip.
* **Change:** one neutral accent (slate `#94a3b8` on dark), **amber `#F59E0B` only** for needs review, **green `#10B981` only** for verified, red only for errors. No violet.
* **Fonts:** Inter + JetBrains Mono (numbers) + **Noto Sans Arabic** from Google Fonts. Space Grotesk headings are optional.
* **RTL first:** `<html dir="rtl" lang="ar">` with an EN/AR toggle. Use logical CSS (`margin-inline-start`, `inset-inline-start`) so the split flips automatically. Numbers are stored as Western digits, and display uses `Intl.NumberFormat(lang === "ar" ? "ar-IQ" : "en", …)` per a user setting.
* **Light theme too:** tokens on `:root`, dark by default, `prefers-color-scheme` respected.
* **Every state:** empty (no scans: "Scan your first invoice"), loading (skeleton rows), model downloading (progress bar from `initializeDeviceModel`), Chrome flag off ("Turn on chrome://flags/#prompt-api-for-gemini-nano-multimodal-input, then restart. Cloud is used meanwhile."), offline (`navigator.onLine` banner; the phone queues locally until back), error (message + Retry).
* **Phone:** 48 px minimum touch targets, a large capture button, and a `manifest.webmanifest` + icons so it installs to the home screen. No service worker, which is not needed for install on Chrome.
* **Dropped from the mock:** sidebar API keys, webhooks and usage, cURL, Live/Test toggle, region latency, profile block, and the fake spinner, zoom and copy behaviours.

---

## 8. Cut list (cut from the top when behind)

1. Price change alerts on Export
2. Row bands highlighted on the photo (needs approximate y per row from the model; never depend on it)
3. Auto edge crop / flatten (manual crop handles stay)
4. Remote Config model names (fall back to constants)
5. Trust label details (keep the badge)
6. Alias learning
7. Ask your invoices

**Never cut:** extraction, the on-device or cloud badge, the math check + escalation, the Check screen, CSV/JSON export, and phone pairing.

---

## 9. Risks to check early (in the first hour)

* **`gemini-4-hydrogen` with App Check and structured output.** Send one test call in step 1. If it errors, escalate with `gemini-3.8-flash` + `thinkingLevel: HIGH` instead.
* **reCAPTCHA Enterprise key.** Creating the key needs the Google Cloud console. Do it during step 3, not at 00:30, because without it AI calls fail on the judges' devices.
* **Firestore 1 MiB doc limit.** A 1600 px JPEG at q 0.8 is about 250–450 KB, and base64 adds a third. Assert < 900 KB before writing, and lower the quality if not.
* **The Arabic hint** (`expectedInputs languages ["ar"]`) may make `LanguageModel.create` reject on some Chrome builds. If it does, retry without it.
* **Heartbeat clock skew.** Compare against `serverTimestamp()` values, not phone `Date.now()`.
