import { initializeApp } from "firebase/app";
import { initializeAppCheck, ReCaptchaEnterpriseProvider } from "firebase/app-check";
import { getAI, GoogleAIBackend } from "firebase/ai";
import { getAuth, onAuthStateChanged, type User } from "firebase/auth";
import { initializeFirestore, persistentLocalCache } from "firebase/firestore";
import { getFunctions } from "firebase/functions";

// Read each variable directly: aliasing import.meta.env makes Vite inline every VITE_ value (debug token included).
export const app = initializeApp({
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
});

// Debug provider only in the dev server (never in a production build); the hosted site uses reCAPTCHA Enterprise.
if (import.meta.env.DEV) (self as any).FIREBASE_APPCHECK_DEBUG_TOKEN = import.meta.env.VITE_APPCHECK_DEBUG_TOKEN || true;
initializeAppCheck(app, {
  provider: new ReCaptchaEnterpriseProvider(import.meta.env.VITE_RECAPTCHA_SITE_KEY || "missing-site-key"),
  isTokenAutoRefreshEnabled: true,
});

export const ai = getAI(app, { backend: new GoogleAIBackend() });
export const auth = getAuth(app);
// Offline cache: the phone can queue scans with no signal and they sync later.
export const db = initializeFirestore(app, { localCache: persistentLocalCache(), ignoreUndefinedProperties: true });
/** Resolves once Firebase has restored (or not) the saved session. */
export const authReady = new Promise<User | null>((res) => { const off = onAuthStateChanged(auth, (u) => { off(); res(u); }); });
export const me = () => { const u = auth.currentUser; if (!u) throw new Error("Please sign in first."); return u; };
export const functions = getFunctions(app, "us-central1");
