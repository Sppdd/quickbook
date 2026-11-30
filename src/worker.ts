// The reader: the laptop takes queued scans and reads them (on-device first). A phone reads its own
// scans in the cloud when the laptop has been silent for 15 s.
import { DEFAULT_CLOUD_MODEL, detect, scan, type Opts } from "./extract";
import { bitmapFromUrl } from "./prep";
import { applyAliases, claim, products, recoverStale, getImage, laptopOnline, patchScan, role, watchQueued } from "./room";
import { loadTemplates } from "./templates";

export interface Live { id: string; stage: string; text: string; thought: string }
export const live: { cur: Live | null; on: () => void } = { cur: null, on: () => {} };
let busy = false;
const pending = new Set<string>();

async function read(id: string) {
  const sc = await claim(id);
  if (!sc) return;
  const jpeg = await getImage(id);
  if (!jpeg) return patchScan(id, { status: "error", error: "Image missing" });
  const bmp = await bitmapFromUrl(jpeg);
  live.cur = { id, stage: "Starting", text: "", thought: "" }; live.on();
  const o: Opts = {
    // Phones have no Prompt API, so they always go to the cloud.
    mode: role === "phone" || sc.forceCloud ? "prefer-cloud" : "prefer-device", cloudModel: DEFAULT_CLOUD_MODEL,
    arabic: localStorage.getItem("qb-arabic") === "1", thinking: false, // thought summaries cost 20-40 s; escalation still thinks (high)
    onStage: (s) => {
      live.cur && ((live.cur.stage = s), (live.cur.text = ""), live.on());
      // Every stage refreshes updatedAt, so a long but live read is never mistaken for a stale one.
      patchScan(id, s.startsWith("Escalating") ? { status: "escalated" } : {}).catch(() => {});
    },
    onText: (t) => { if (live.cur) { live.cur.text = t; live.on(); } },
    onThought: (t) => { if (live.cur) { live.cur.thought = t; live.on(); } },
  };
  try {
    const tpls = loadTemplates();
    const tpl = tpls.length ? await detect(bmp, tpls, o) : null;
    o.known = (await products().catch(() => [])).map((p) => p.name);
    const r = await scan(bmp, tpl, o);
    await applyAliases(r.doc.lines);
    // Clean reads are "ready"; flagged ones "needs_review". Either way a person approves.
    await patchScan(id, { status: r.doc.needsReview ? "needs_review" : "ready", source: r.doc.inferenceSource, escalated: r.escalated, stages: r.stages, raw: r.raw, doc: r.doc, transcriptJson: JSON.stringify(r.transcript), plan: r.plan });
  } catch (e) {
    await patchScan(id, { status: "error", error: (e as Error).message });
  } finally { live.cur = null; live.on(); }
}

async function pump() {
  if (busy) return;
  busy = true;
  try {
    for (const id of pending) {
      if (role === "phone" && laptopOnline()) break; // laptop will take it
      pending.delete(id);
      await read(id).catch((e) => console.error(e));
    }
  } finally { busy = false; }
}

/** Start reading queued scans on this device. Phones wait 15 s for the laptop first. */
export function startWorker() {
  // A read that this device started before a reload can't finish; requeue anything idle for 2 min.
  if (role === "laptop") { recoverStale().catch(() => {}); setInterval(() => recoverStale().catch(() => {}), 60_000); }
  watchQueued((ids) => {
    for (const id of ids) {
      if (pending.has(id)) continue;
      pending.add(id);
      if (role === "phone") setTimeout(pump, 15_500); else pump();
    }
  });
  if (role === "phone") setInterval(pump, 5_000);
}
