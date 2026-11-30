# QuickBook: Devpost submission text

## Project name
QuickBook

## Elevator pitch (≤200 chars)
Photograph paper and handwritten Arabic supplier invoices; Gemini Nano reads them on your laptop, code checks every line's math, and the cloud steps in only when the numbers don't add up.

## Try it out
- https://quickbook-hybrid.web.app
- https://github.com/Sppdd/quickbook

## Built with
firebase-ai-logic, gemini-nano, chrome-prompt-api, gemini, firebase-app-check, recaptcha-enterprise, cloud-firestore, firebase-authentication, firebase-hosting, typescript, vite

## About the project

### Inspiration
Small shops in Iraq buy from dozens of suppliers who hand over printed or handwritten Arabic bills. Someone then types every line into a spreadsheet or inventory tool. Receipt apps are built for expense reports (one total, one merchant), and accounting tools expect purchase invoices typed in by hand. Neither handles a handwritten Arabic bill with 20 item lines and Eastern digits, and neither tells you when the supplier's arithmetic is wrong.

### What it does
QuickBook is the front door to your books:
- **Scan**: photograph invoices with your phone (or the laptop's webcam), in batches. Each photo is resized, contrast-boosted and checked for blur and darkness.
- **Read on-device**: the laptop reads each invoice with Gemini Nano in Chrome through Firebase AI Logic, into a fixed JSON schema: supplier, number, date, currency and every line.
- **Check the math**: code recomputes qty × price for every line and the invoice total. If the on-device read fails, the invoice is re-read once in the cloud with a stronger model (gemini-4-hydrogen, high thinking).
- **Review beside the photo**: an editable table next to the zoomable invoice photo; rows that don't add up are amber, with "20 × 1,500 = 30,000, printed 32,000" right under them.
- **Export**: only approved invoices become CSV (Excel-ready, Arabic-safe) or JSON, with supplier price-change highlights.
- **Ask your invoices**: "How much did I spend this month?" Code finds the rows and computes the numbers; the model only phrases the answer and links the invoices it used.
- Every scan shows an **On-device** or **Cloud** badge, so you always know when data left the machine.

### How we built it
- **Firebase AI Logic hybrid inference** (`getGenerativeModel` with `InferenceMode.PREFER_ON_DEVICE`): Gemini Nano through Chrome's Prompt API first, `gemini-3.8-flash` as the cloud fallback. `response.inferenceSource` drives the badge.
- **Structured output on both paths**: the same JSON Schema is the cloud `responseJsonSchema` and the on-device `responseConstraint`. Streaming shows progress as it reads.
- **Escalation**: one `ONLY_IN_CLOUD` retry with `gemini-4-hydrogen` and `thinkingLevel: HIGH`, only when the math check fails.
- **Phone ↔ laptop**: Firestore carries photos and results between devices in a room. The phone pairs with a QR code or by signing in to the same account. Rooms are protected by Firestore security rules.
- **Security**: Firebase App Check (reCAPTCHA Enterprise in production, the debug provider only in the dev server), Firebase Auth (Google, email/password, or guest with account upgrade).
- **Ask**: on-device is single-turn, so the app keeps its own memory (last 4 Q/A pairs) and keeps prompts under the 9,216-token on-device limit; trend questions go to the cloud.
- Vanilla TypeScript + Vite, Firebase Hosting. Open source under Apache 2.0.

### Challenges we ran into
- **Models "fixing" numbers.** A cloud model silently changed a printed 1,500 to 1,600 so a row would add up, which would hide real supplier mistakes. The prompt now forbids correcting printed values; the app does the math.
- **Small on-device context.** Dense invoices are split into regions and table strips, merged with overlap de-duplication.
- **Arabic layout.** Right-to-left tables, Eastern Arabic digits, and English UI labels inside an RTL page all needed care.
- **Hackathon-time production hygiene.** We caught the App Check debug token being inlined into the production bundle and fixed it before it shipped.

### Accomplishments that we're proud of
- An invoice goes from a phone photo to verified, exportable rows, and the user always sees which engine read it.
- Escalation is driven by a deterministic check, not by guessing whether the model "felt unsure".
- Raw model output and the human-corrected invoice are stored side by side, so on-device and cloud mistakes can be compared.

### What we learned
Hybrid AI works best when code decides when to escalate. A cheap, checkable rule (does the math add up?) is a better router than the model's own confidence, and it keeps most reads on the device.

### What's next for QuickBook
- Supplier templates learned from approved invoices.
- A supplier ledger with balance checks (previous balance + total = remaining).
- Direct import formats for common accounting and inventory tools.
- Android, where Gemini Nano runs through the same Firebase AI Logic SDK.
