import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, GoogleAIBackend } from "firebase/ai";

const e = import.meta.env;
export const app = initializeApp({
  apiKey: e.VITE_FIREBASE_API_KEY,
  authDomain: e.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: e.VITE_FIREBASE_PROJECT_ID,
  storageBucket: e.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: e.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: e.VITE_FIREBASE_APP_ID,
});

// Debug provider is acceptable for the hackathon; the token is printed in the console
// (or read from the gitignored .env) and must be registered in App Check > Manage debug tokens.
(self as any).FIREBASE_APPCHECK_DEBUG_TOKEN = e.VITE_APPCHECK_DEBUG_TOKEN || true;
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider("unused-with-debug-token"),
  isTokenAutoRefreshEnabled: true,
});

export const ai = getAI(app, { backend: new GoogleAIBackend() });
