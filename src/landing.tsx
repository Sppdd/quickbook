// Public landing page (React, code-split): the Cairn layout with QuickBook's story, real recorded reads,
// the positioning against enterprise document AI, and the animated pipeline explainer.
import * as React from "react";
import { createRoot } from "react-dom/client";
import CairnAgentsLanding from "./cairn/cairn";
import { mountExplainer } from "./explainer";
import EXAMPLES from "./examples.json";
import "./landing.css";

type Ex = (typeof EXAMPLES)[number];
const fmt = (n: number | null | undefined) => (n == null ? "—" : n.toLocaleString("en-US"));
const exact = (e: Ex) => e.doc.lines.filter((l, i) => e.truth[i] && l.quantity === e.truth[i].q && l.unitPrice === e.truth[i].p && l.lineTotal === e.truth[i].t).length;
const ALL_LINES = EXAMPLES.reduce((s, e) => s + e.truth.length, 0), ALL_EXACT = EXAMPLES.reduce((s, e) => s + exact(e), 0);
const CAUGHT = EXAMPLES.reduce((s, e) => s + e.doc.lines.filter((l, i) => l.bad && e.truth[i]?.bad).length, 0);
// The bill rendered in Noto Naskh on ruled paper; call it what it is.
const LABEL: Record<string, string> = { handwritten: "Ruled-paper bill · Eastern digits" };

function Examples() {
  const [i, setI] = React.useState(0), e = EXAMPLES[i];
  const rtl = e.lang === "ar";
  return (
    <section className="qb-sec" data-sec="examples" id="examples">
      <p className="cnl-kicker">Recorded runs</p>
      <h2 className="cnl-h2 qb-h2">Real invoices in, checked rows out.</h2>
      <p className="qb-lede">
        Four test invoices run through QuickBook's actual pipeline on 30 Nov 2026, forced to the cloud ({ALL_EXACT} of {ALL_LINES} line items read exactly).
        In the app, Chrome's on-device Gemini Nano reads first; these recordings show the same two-stage pipeline and math check.
      </p>
      <div className="qb-tabs" role="tablist" aria-label="Examples">
        {EXAMPLES.map((x, k) => (
          <button key={x.id} role="tab" aria-selected={k === i} onClick={() => setI(k)} type="button">
            <b>{LABEL[x.id] ?? x.title}</b><span>{x.who}</span>
          </button>
        ))}
      </div>
      <div className="qb-ex" key={e.id}>
        <figure className="qb-photo"><img src={e.img} alt={`${e.title}: photo of the invoice`} loading="lazy" /></figure>
        <div className="qb-out">
          <div className="qb-meta">
            <span className={"qb-src " + (e.source === "on-device" ? "dev" : "cloud")}>{e.escalated ? "Cloud · escalated" : "Cloud · gemini-3.8-flash"}</span>
            <span className="qb-mono">{(e.ms / 1000).toFixed(1)} s</span>
            <span className={"qb-verdict " + (e.doc.needsReview ? "warn" : "ok")}>{e.doc.needsReview ? "Needs review" : `${exact(e)} of ${e.truth.length} verified`}</span>
          </div>
          <dl className="qb-head" dir={rtl ? "rtl" : "ltr"}>
            <div><dt>Supplier</dt><dd>{e.doc.supplier}</dd></div>
            <div><dt>No.</dt><dd className="qb-mono">{e.doc.invoiceNumber}</dd></div>
            <div><dt>Date</dt><dd className="qb-mono">{e.doc.date}</dd></div>
            <div><dt>Total</dt><dd className="qb-mono">{fmt(e.doc.total)} {e.doc.currency}</dd></div>
          </dl>
          <table className="qb-rows">
            <thead><tr><th>Item</th><th>Qty</th><th>Price</th><th>Total</th><th aria-label="Check" /></tr></thead>
            <tbody>
              {e.doc.lines.map((l, k) => (
                <tr key={k} className={l.bad ? "bad" : ""}>
                  <td dir="auto">{l.itemName}</td><td className="qb-mono">{fmt(l.quantity)}</td><td className="qb-mono">{fmt(l.unitPrice)}</td><td className="qb-mono">{fmt(l.lineTotal)}</td>
                  <td className="qb-st">{l.bad ? `${fmt(l.quantity)} × ${fmt(l.unitPrice)} = ${fmt((l.quantity ?? 0) * (l.unitPrice ?? 0))}` : "✓"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="qb-note">
            {e.doc.needsReview
              ? "The supplier's own arithmetic is wrong on this bill. The math check failed, the cloud re-read with a stronger model returned the same printed numbers, and the row stays amber for a person to fix. Nothing was silently corrected."
              : "Every line's qty × price and the invoice total add up, so this invoice is ready to approve and export."}
          </p>
        </div>
      </div>
    </section>
  );
}

function Pitch() {
  return (
    <section className="qb-sec" data-sec="why" id="why">
      <p className="cnl-kicker">Why QuickBook</p>
      <h2 className="cnl-h2 qb-h2">Enterprise-grade document parsing, sized for a shop and a household.</h2>
      <p className="qb-lede">
        Platforms like Reducto turn complex documents into structured data for engineering teams: an API, per-page pricing, a developer to wire it up.
        A mini-market owner with a stack of handwritten Arabic bills has none of that. QuickBook brings the same idea (parse, structure, verify) to a phone camera and a laptop, with the reading done on the device.
      </p>
      <div className="qb-vs">
        <div><h3>Developer document-AI platforms</h3><ul>
          <li>Built for engineering teams and pipelines</li><li>Pay per page or per call</li><li>Documents usually processed on the vendor's servers</li><li>You integrate an API, then build the review screen</li></ul></div>
        <div className="us"><h3>QuickBook</h3><ul>
          <li>Built for a shop owner, a restaurant, a household</li><li>On-device reads cost nothing per page</li><li>Gemini Nano reads on your laptop; cloud only when the math fails</li><li>Photo, check, approve and export are the app</li></ul></div>
      </div>
      <div className="qb-who">
        <div><span className="qb-tag">Personal</span><b>Know what you actually pay</b><p>Pharmacy, household and repair receipts; spot when the same item quietly costs more; split shared costs by line.</p></div>
        <div><span className="qb-tag">Small business</span><b>Supplier bills into your books, untyped</b><p>Shops with dozens of suppliers and 1,000+ items, restaurants buying on market bills, contractors with site receipts. Catch a supplier's math mistake before you pay it.</p></div>
      </div>
      <p className="qb-fine">Reducto is a trademark of its owner. QuickBook is an independent open-source project, not affiliated with or endorsed by Reducto.</p>
    </section>
  );
}

function Under() {
  const ref = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => { if (ref.current) mountExplainer(ref.current); }, []);
  return (
    <section className="qb-sec" data-sec="product" id="product">
      <p className="cnl-kicker">Under the hood</p>
      <h2 className="cnl-h2 qb-h2">Models read. Code counts.</h2>
      <p className="qb-lede">Follow one invoice through the real pipeline. Pick a scenario, or click any step.</p>
      <div ref={ref} className="qb-ex-host" />
      <ul className="qb-facts">
        <li><b>Firebase AI Logic hybrid inference.</b> <code>InferenceMode.PREFER_ON_DEVICE</code>: Gemini Nano in Chrome first, Gemini in the cloud as fallback. Every scan stores <code>inferenceSource</code> and shows an On-device or Cloud badge.</li>
        <li><b>Two stages, one schema each.</b> The model copies the invoice as printed, then maps which column is which. The same JSON Schema is the on-device <code>responseConstraint</code> and the cloud <code>responseJsonSchema</code>.</li>
        <li><b>Escalation by rule.</b> The cloud (<code>gemini-4-hydrogen</code>, thinking HIGH) is called only when qty × price or the total doesn't add up.</li>
        <li><b>Protected.</b> Firebase App Check (reCAPTCHA Enterprise) guards the Gemini API; Firestore rules scope every invoice to its owner's room.</li>
      </ul>
    </section>
  );
}

const [P, H, M] = EXAMPLES;
export function mountLanding(root: HTMLElement, h: { onStart: () => void; onSignIn: () => void }) {
  root.innerHTML = "";
  // The page is English: render it left-to-right even though the app defaults to RTL for Arabic.
  const dir = root.getAttribute("dir"); root.setAttribute("dir", "ltr");
  const r = createRoot(root);
  const leave = (f: () => void) => () => { r.unmount(); dir == null ? root.removeAttribute("dir") : root.setAttribute("dir", dir); f(); };
  r.render(
    <CairnAgentsLanding
      brand="QuickBook"
      logo={<img src="/icon.svg" alt="" width={24} height={24} style={{ borderRadius: 6 }} />}
      nav={[{ label: "Examples", href: "#examples" }, { label: "Why", href: "#why" }, { label: "How it works", href: "#product" }, { label: "GitHub", href: "https://github.com/Sppdd/quickbook" }]}
      login={{ label: "Sign in", href: "#" }}
      action={{ label: "Try it free" }}
      announcement={{ label: "Built with Firebase AI Logic · #BuildHybridAI 2026", href: "#product" }}
      title={"Paper invoices in.\nVerified data out."}
      subtitle="Photograph supplier bills in Arabic or English. Gemini Nano reads them on your own laptop, code checks every line's math, and the cloud steps in only when the numbers don't add up."
      primaryAction={{ label: "Try it now, no account" }}
      liveCalls={null}
      scenarios={[
        { label: "Printed bill", alert: `${P.doc.supplier} · No. ${P.doc.invoiceNumber} · ${P.truth.length} lines`, reply: `${exact(P)} of ${P.truth.length} lines verified · total ${fmt(P.doc.total)} IQD ✓ ready to export`, voice: "Photo from the phone, sent to the laptop" },
        { label: "Supplier mistake", alert: `${H.doc.supplier} · ${H.truth.length} lines · Eastern digits`, reply: "Row 3: 2 × 61,000 = 122,000, printed 126,000. Flagged for you; nothing silently corrected.", voice: "Math failed, re-read in the cloud" },
        { label: "Market bill", alert: `${M.doc.supplier} · kilograms with decimals`, reply: `12.5 kg × 1,250 = 15,625 ✓ · ${exact(M)} of ${M.truth.length} lines verified`, voice: "Read, checked, exported as CSV" },
      ]}
      logosLabel="Built with"
      logos={[{ name: "Firebase AI Logic", style: "mono" }, { name: "Gemini Nano", style: "mono" }, { name: "Chrome Prompt API", style: "mono" }, { name: "App Check", style: "mono" }, { name: "Cloud Firestore", style: "mono" }, { name: "Firebase Hosting", style: "mono" }]}
      canvas={null}
      call={null}
      quotes={null}
      stats={{ kicker: "Recorded test set", title: "Numbers from real runs, not promises.", items: [
        { value: ALL_EXACT, suffix: `/${ALL_LINES}`, label: "line items read exactly", note: "4 invoices: printed, ruled paper, market, pharmacy" },
        { value: CAUGHT, label: "supplier mistake caught", note: "flagged, never silently fixed" },
        { value: 0, label: "printed numbers changed by a model", note: "code copies every digit from the printed cells" },
        { value: 2, label: "languages on the same pipeline", note: "Arabic (Eastern and Western digits) and English" },
      ] }}
      cta={{ kicker: "Open source · Apache 2.0", title: "Your invoices,\nread on your own device.", text: "Start as a guest in seconds, or sign in with Google or email to use your phone and laptop together.", action: "Try it now", assurances: ["No account needed to try", "On-device reads first", "Export CSV and JSON"] }}
      footer={{ tagline: "Paper and handwritten supplier invoices in, verified data out.", note: "Adapted from Cairn by Kedhareswer Naidu (MIT)",
        columns: [{ title: "Product", links: [{ label: "Examples", href: "#examples" }, { label: "How it works", href: "#product" }] }, { title: "Project", links: [{ label: "GitHub", href: "https://github.com/Sppdd/quickbook" }, { label: "License (Apache 2.0)", href: "https://github.com/Sppdd/quickbook/blob/main/LICENSE" }] }] }}
      images={{ hero: "", canvas: "", call: "", cta: "" }}
      palette={{ bg: "#f6f4f1", night: "#110d0d", accent: "#c026d3", agent: "#9d17a0", ridges: ["#2b1736", "#7a3f86", "#4a2a57", "#341d40", "#24142d", "#160d1c"] }}
      scheme="dark"
      onAction={leave(h.onStart)}
      onLogin={leave(h.onSignIn)}
    >
      <Examples />
      <Pitch />
      <Under />
    </CairnAgentsLanding>,
  );
}
