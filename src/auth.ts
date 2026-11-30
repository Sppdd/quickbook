// Sign-in: Google or email/password, plus "try as guest" (anonymous). A guest who later creates an account
// is upgraded in place (link), so the same uid keeps its room and invoices.
import {
  createUserWithEmailAndPassword, EmailAuthProvider, GoogleAuthProvider, linkWithCredential, linkWithPopup,
  sendPasswordResetEmail, signInAnonymously, signInWithCredential, signInWithEmailAndPassword, signInWithPopup, signOut,
} from "firebase/auth";
import { auth } from "./firebase";
import { forget } from "./room";
import { $ } from "./ui";

const MSG: Record<string, string> = {
  "auth/invalid-credential": "Wrong email or password.",
  "auth/wrong-password": "Wrong email or password.",
  "auth/user-not-found": "No account with that email. Choose “Create account”.",
  "auth/email-already-in-use": "That email already has an account. Sign in instead.",
  "auth/weak-password": "Use at least 6 characters for the password.",
  "auth/invalid-email": "That email address doesn't look right.",
  "auth/popup-closed-by-user": "The Google window was closed before signing in.",
  "auth/popup-blocked": "The browser blocked the Google window. Allow pop-ups for this site and try again.",
  "auth/operation-not-allowed": "This sign-in method isn't turned on for the project yet.",
  "auth/too-many-requests": "Too many attempts. Wait a minute and try again.",
  "auth/network-request-failed": "No connection. Check your internet and try again.",
};
const say = (e: unknown) => MSG[(e as { code?: string }).code ?? ""] ?? (e as Error).message;
const guest = () => auth.currentUser?.isAnonymous === true;

export async function google() {
  const p = new GoogleAuthProvider();
  if (!guest()) return signInWithPopup(auth, p);
  try { return await linkWithPopup(auth.currentUser!, p); }
  catch (e) {
    // That Google account already exists: sign in to it instead (the guest's data stays with the guest).
    const cred = GoogleAuthProvider.credentialFromError(e as never);
    if ((e as { code?: string }).code === "auth/credential-already-in-use" && cred) { forget(); return signInWithCredential(auth, cred); }
    throw e;
  }
}
export function createAccount(email: string, pw: string) {
  return guest() ? linkWithCredential(auth.currentUser!, EmailAuthProvider.credential(email, pw)) : createUserWithEmailAndPassword(auth, email, pw);
}
export const signInEmail = async (email: string, pw: string) => { if (guest()) forget(); return signInWithEmailAndPassword(auth, email, pw); };
export const signOutAll = async () => { forget(); await signOut(auth); location.hash = ""; location.reload(); };

/** Render the sign-in screen. `upgrading` = a guest is saving their work to an account. */
export function mountAuth(root: HTMLElement, done: () => void, upgrading = false) {
  let mode: "in" | "up" = upgrading ? "up" : "in";
  // First screen is a product page, not a login form: a bare password form on a new domain looks like phishing to Chrome.
  const landing = () => {
    root.innerHTML = `<div class="onboard landing">
      <div class="hero"><span class="logo big">QB</span><h1>QuickBook</h1>
      <p>Turn paper and handwritten Arabic supplier invoices into checked data you can import anywhere.</p></div>
      <ul class="features">
        <li><b>Photograph</b> invoices with your phone, in batches.</li>
        <li><b>Read privately</b> on your laptop with Gemini Nano in Chrome; the cloud is used only when the math doesn't add up.</li>
        <li><b>Check</b> every line beside the photo; amber rows show what to fix.</li>
        <li><b>Export</b> verified CSV/JSON, track supplier prices, ask questions about your invoices.</li>
      </ul>
      <div class="cta"><button class="btn pri big" id="start" type="button">Try it now, no account needed</button>
        <button class="btn ghost" id="signin" type="button">Sign in or create an account</button></div>
      <p class="foot muted">Open source (Apache 2.0) · <a href="https://github.com/Sppdd/quickbook" target="_blank" rel="noopener">github.com/Sppdd/quickbook</a> · Built with Firebase AI Logic for #BuildHybridAI 2026</p>
      <p id="aerr" class="err" role="alert"></p></div>`;
    $("#signin").onclick = render;
    $("#start").onclick = async () => {
      $<HTMLButtonElement>("#start").disabled = true;
      try { await signInAnonymously(auth); done(); } catch (e) { $("#aerr").textContent = say(e); $<HTMLButtonElement>("#start").disabled = false; }
    };
  };
  const render = () => {
    root.innerHTML = `<div class="onboard auth">
      <div class="hero"><span class="logo big">QB</span><h1>QuickBook</h1>
      <p>${upgrading ? "Create an account to keep this room and its invoices, and open them on any device." : "Paper and handwritten supplier invoices in, checked data out. Sign in to keep your invoices on all your devices."}</p></div>
      <div class="authcard card">
        <button class="btn gbtn" id="g" type="button"><svg viewBox="0 0 48 48" aria-hidden="true"><path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z"/><path fill="#FF3D00" d="M6.3 14.7l6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3.1l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/><path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-7.9l-6.5 5C9.5 39.6 16.2 44 24 44z"/><path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z"/></svg>Continue with Google</button>
        <div class="or"><span>or</span></div>
        <div class="seg" role="tablist"><button type="button" role="tab" data-m="in" aria-selected="${mode === "in"}">Sign in</button><button type="button" role="tab" data-m="up" aria-selected="${mode === "up"}">Create account</button></div>
        <form id="ef" class="authform">
          <label>Email<input id="em" type="email" autocomplete="email" required dir="ltr"></label>
          <label>Password<input id="pw" type="password" autocomplete="${mode === "in" ? "current-password" : "new-password"}" minlength="6" required dir="ltr"></label>
          <button class="btn pri" type="submit">${mode === "in" ? "Sign in" : "Create account"}</button>
          ${mode === "in" ? `<button class="btn ghost" type="button" id="reset">Forgot password?</button>` : ""}
        </form>
        <p id="aerr" class="err" role="alert"></p><p id="aok" class="ok" role="status"></p>
      </div>
      <p class="guest">${upgrading ? `<button class="btn ghost" id="back" type="button">Not now</button>` : `<button class="btn ghost" id="back" type="button">← Back</button>`}</p>
    </div>`;
    const err = (e: unknown) => { $("#aerr").textContent = say(e); $("#aok").textContent = ""; };
    const busy = async (f: () => Promise<unknown>) => {
      root.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.disabled = true));
      try { await f(); done(); } catch (e) { err(e); root.querySelectorAll<HTMLButtonElement>("button").forEach((b) => (b.disabled = false)); }
    };
    root.querySelectorAll<HTMLButtonElement>("[data-m]").forEach((b) => (b.onclick = () => { mode = b.dataset.m as typeof mode; render(); }));
    $("#g").onclick = () => busy(google);
    $("#ef").onsubmit = (e) => {
      e.preventDefault();
      const em = $<HTMLInputElement>("#em").value.trim(), pw = $<HTMLInputElement>("#pw").value;
      busy(() => (mode === "in" ? signInEmail(em, pw) : createAccount(em, pw)));
    };
    document.getElementById("reset")?.addEventListener("click", async () => {
      const em = $<HTMLInputElement>("#em").value.trim();
      if (!em) return err({ message: "Type your email first, then press “Forgot password?”." });
      try { await sendPasswordResetEmail(auth, em); $("#aerr").textContent = ""; $("#aok").textContent = `If ${em} has an account, a reset link is on its way.`; } catch (e) { err(e); }
    });
    document.getElementById("back")?.addEventListener("click", () => (upgrading ? location.reload() : landing()));
  };
  upgrading ? render() : landing();
}
