# Receipt Tracker

Scan printed or handwritten (Arabic) supplier invoices into validated line items, with per-item price history, price-increase alerts and Excel-friendly CSV export. Built for #BuildHybridAI 2026 with **Firebase AI Logic hybrid inference**: Gemini Nano on-device in Chrome first, cloud Gemini as fallback. A badge shows which one answered each scan, so private invoices can stay on the machine.

## Where AI Logic is called
- `src/firebase.ts`: `initializeApp`, App Check (debug provider), `getAI(app, { backend: new GoogleAIBackend() })`.
- `src/extract.ts`
  - `createModel()`: `getGenerativeModel(ai, { mode: InferenceMode.PREFER_ON_DEVICE | PREFER_IN_CLOUD | ONLY_IN_CLOUD, ... })` with a JSON schema.
  - `initDevice()`: `initializeDeviceModel(progress)`, called from the "Download on-device model" click.
  - `scan()` / `run()`: `generateContent([prompt, image])`, reads `response.inferenceSource` for the badge, and **escalates to `ONLY_IN_CLOUD` once** if on-device output fails validation.
- `src/validate.ts`: qty × price = line total, line totals = document total, empty required fields set `needsReview` (tests in `validate.test.ts`).

## Setup
```bash
npm install
cp .env.example .env.local   # fill the Firebase web config
npm run dev
```
1. Firebase console: create project, AI Services > AI Logic > Get started > Gemini Developer API, register a web app.
2. App Check: run the app, copy the debug token printed in the browser console, register it under App Check > Apps > Manage debug tokens. Never commit it.
3. On-device: Chrome desktop 139+, enable `chrome://flags/#prompt-api-for-gemini-nano-multimodal-input`, restart, then click "Download on-device model" (may take minutes).
4. Deploy: `npm run build && npx -y firebase-tools@latest deploy --only hosting`.

`npm test` runs the validation tests. Data is stored in browser `localStorage` (documents, products with alias matching, price history). Firestore is not used yet.

## Other platforms
The JSON schema and validation logic are platform independent; Android (Gemini Nano via AI Logic) and iOS (Apple Foundation Models via AI Logic) could reuse them as is.

Licensed under Apache 2.0.
