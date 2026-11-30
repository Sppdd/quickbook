// Pairing room + Firestore data access. Everything lives under rooms/{roomId}/… so one rule guards it.
import {
  collection, deleteDoc, deleteField, doc, getDoc, getDocs, limit, onSnapshot, orderBy, query, runTransaction,
  serverTimestamp, setDoc, Timestamp, updateDoc, where, writeBatch, type Unsubscribe,
} from "firebase/firestore";
import { db, me } from "./firebase";
import { dupKey, norm } from "./store";
import type { Invoice, Scan } from "./types";
import { validate } from "./validate";

export type Role = "laptop" | "phone";
const K = { room: "qb-room", role: "qb-role" };
export let roomId = localStorage.getItem(K.room) ?? "";
export let role = (localStorage.getItem(K.role) as Role | null) ?? null;
const sub = (name: string) => collection(db, "rooms", roomId, name);
const ref = (name: string, id: string) => doc(db, "rooms", roomId, name, id);
const setRoom = (id: string, r: Role) => { roomId = id; role = r; localStorage.setItem(K.room, id); localStorage.setItem(K.role, r); };
export const forget = () => { localStorage.removeItem(K.room); localStorage.removeItem(K.role); };
export const leave = () => { forget(); location.hash = ""; location.reload(); };
/** The room an account already belongs to (so a second device signed in to the same account needs no code). */
export async function accountRoom(): Promise<{ roomId: string; role: Role } | null> {
  const d = await getDoc(doc(db, "users", me().uid));
  return d.exists() && d.data().roomId ? (d.data() as { roomId: string; role: Role }) : null;
}
export const useRoom = (id: string, r: Role) => setRoom(id, r);
/** After a guest upgrades to an account, record the room on the account. */
export const rememberRoom = () => (roomId && role ? remember(roomId, role) : Promise.resolve());
const remember = (id: string, r: Role) => setDoc(doc(db, "users", me().uid), { roomId: id, role: r, email: me().email ?? null }, { merge: true });

const sixDigits = () => String(100000 + (crypto.getRandomValues(new Uint32Array(1))[0] % 900000));
const TEN_MIN = 10 * 60_000;

/** Laptop: create a room it owns. */
export async function createRoom() {
  const u = me(), r = doc(collection(db, "rooms")), code = sixDigits();
  await setDoc(r, { ownerUid: u.uid, code, codeExpires: Timestamp.fromMillis(Date.now() + TEN_MIN), heartbeatAt: serverTimestamp(), createdAt: serverTimestamp() });
  await setDoc(doc(db, "rooms", r.id, "members", u.uid), { code, device: "laptop" });
  await remember(r.id, "laptop");
  setRoom(r.id, "laptop");
}

/** Laptop: issue a fresh 6-digit code valid for 10 minutes. */
export async function newCode(): Promise<string> {
  const code = sixDigits(), expires = Timestamp.fromMillis(Date.now() + TEN_MIN);
  await updateDoc(doc(db, "rooms", roomId), { code, codeExpires: expires });
  await setDoc(doc(db, "codes", code), { roomId, expires });
  return code;
}

/** Phone: join a room with the code shown on the laptop. */
export async function join(code: string) {
  const u = me();
  const c = await getDoc(doc(db, "codes", code.trim()));
  if (!c.exists() || c.data().expires.toMillis() < Date.now()) throw new Error("That code is wrong or expired. Make a new one on the laptop.");
  await setDoc(doc(db, "rooms", c.data().roomId, "members", u.uid), { code: code.trim(), device: "phone" });
  await remember(c.data().roomId, "phone");
  setRoom(c.data().roomId, "phone");
}

// ---- presence: every device writes a heartbeat every 10 s to presence/{deviceId}.
// Online = its timestamp changed within the last 25 s by OUR clock, so phone/laptop clock skew doesn't matter.
export interface Presence { id: string; role: Role; name: string; nano: string; uid: string; online?: boolean }
export const deviceId = localStorage.getItem("qb-device") ?? (() => { const d = crypto.randomUUID(); localStorage.setItem("qb-device", d); return d; })();
const deviceName = () => {
  const u = navigator.userAgent;
  const os = /iPhone/.test(u) ? "iPhone" : /iPad/.test(u) ? "iPad" : /Android/.test(u) ? "Android phone" : /Mac/.test(u) ? "Mac" : /Windows/.test(u) ? "Windows PC" : /Linux/.test(u) ? "Linux PC" : "Device";
  return `${os} · ${/Edg\//.test(u) ? "Edge" : /Chrome\//.test(u) ? "Chrome" : /Safari\//.test(u) ? "Safari" : /Firefox\//.test(u) ? "Firefox" : "browser"}`;
};
export function beat(nano: () => string) {
  const tick = () => setDoc(ref("presence", deviceId), { id: deviceId, role, name: deviceName(), nano: nano(), uid: me().uid, at: serverTimestamp() }).catch(() => {});
  tick(); return setInterval(tick, 10_000);
}
const seen = new Map<string, { at: number; local: number }>();
let peers: Presence[] = [];
const isOn = (id: string) => Date.now() - (seen.get(id)?.local ?? 0) < 25_000;
/** Other devices in this room that are online now. */
export const others = () => peers.filter((p) => p.id !== deviceId && isOn(p.id));
export const laptopOnline = () => role === "laptop" || others().some((p) => p.role === "laptop");
export function watchPresence(cb: () => void): Unsubscribe {
  const off = onSnapshot(sub("presence"), (q) => {
    peers = q.docs.map((d) => d.data() as Presence & { at?: Timestamp });
    for (const d of q.docs) {
      const at = (d.data().at as Timestamp | null)?.toMillis?.() ?? 0, prev = seen.get(d.id);
      // First sight: trust it only if it looks recent (skew allowance); afterwards any change means alive.
      if (!prev) seen.set(d.id, { at, local: Math.abs(Date.now() - at) < 60_000 ? Date.now() : 0 });
      else if (prev.at !== at) seen.set(d.id, { at, local: Date.now() });
    }
    cb();
  });
  const t = setInterval(cb, 3000);
  return () => { off(); clearInterval(t); };
}

// ---- scans
export const watchScans = (cb: (s: Scan[]) => void) =>
  onSnapshot(query(sub("scans"), orderBy("createdAt", "desc"), limit(60)), (q) => cb(q.docs.map((d) => d.data() as Scan)));
export const watchScan = (id: string, cb: (s: Scan | undefined) => void) => onSnapshot(ref("scans", id), (d) => cb(d.data() as Scan | undefined));
export const getImage = async (id: string) => (await getDoc(ref("scanImages", id))).data()?.jpeg as string | undefined;

export async function addScan(jpeg: string, thumb: string, prepMs: number, warn: string) {
  const id = crypto.randomUUID();
  if (jpeg.length > 950_000) throw new Error("Photo is too large to store; try again closer or with less background.");
  // Image first, so a reader that sees the queued scan can always load it.
  await setDoc(ref("scanImages", id), { jpeg });
  const s: Scan = { id, status: "queued", thumb, createdAt: Date.now(), by: role ?? "laptop", prepMs, warn };
  await setDoc(ref("scans", id), s);
  return id;
}
export const patchScan = (id: string, p: Partial<Scan>) => updateDoc(ref("scans", id), { ...p, updatedAt: Date.now() } as any);

/** Take a queued scan so only one device reads it. Returns null if someone else got it first. */
export const claim = (id: string) => runTransaction(db, async (t) => {
  const s = await t.get(ref("scans", id));
  if (s.data()?.status !== "queued") return null;
  t.update(ref("scans", id), { status: "reading", updatedAt: Date.now(), readBy: role });
  return s.data() as Scan;
});
/** Send a scan back to the queue; forceCloud makes the next read skip on-device. */
export const requeue = (id: string, forceCloud: boolean) =>
  updateDoc(ref("scans", id), { status: "queued", forceCloud, doc: deleteField(), error: deleteField(), stages: deleteField(), raw: deleteField(), escalated: deleteField(), source: deleteField(), transcriptJson: deleteField(), plan: deleteField(), rejectReason: deleteField(), updatedAt: Date.now() });
/** Scans stuck mid-read (the reading device reloaded or closed) go back to the queue. */
export async function recoverStale(maxAgeMs = 120_000) {
  const q = await getDocs(query(sub("scans"), where("status", "in", ["reading", "escalated"])));
  const old = q.docs.map((d) => d.data() as Scan).filter((s) => Date.now() - (s.updatedAt ?? s.createdAt) > maxAgeMs);
  await Promise.all(old.map((s) => requeue(s.id, !!s.forceCloud)));
  return old.length;
}
export const watchQueued = (cb: (ids: string[]) => void) =>
  onSnapshot(query(sub("scans"), where("status", "==", "queued")), (q) => cb(q.docs.map((d) => d.id)));
export async function deleteScan(id: string) {
  const b = writeBatch(db); b.delete(ref("scans", id)); b.delete(ref("scanImages", id)); b.delete(ref("invoices", id)); await b.commit();
}

// ---- products / aliases
export interface Product { id: string; name: string; aliases: string[] }
export const products = async () => (await getDocs(sub("products"))).docs.map((d) => d.data() as Product);
/** Replace item names the model got wrong before with the name a person corrected them to. */
export async function applyAliases(lines: { itemName: string }[]) {
  const all = await products();
  for (const l of lines) {
    const k = norm(l.itemName);
    const p = k && all.find((x) => norm(x.name) === k || x.aliases.some((a) => norm(a) === k));
    if (p) l.itemName = p.name;
  }
}

// ---- approve: invoice (raw + corrected), price history, aliases, status, in one batch
export async function approve(scan: Scan, inv: Invoice) {
  const raw = JSON.parse(scan.raw || "{}"), all = await products(), b = writeBatch(db);
  b.set(ref("invoices", scan.id), inv);
  b.update(ref("scans", scan.id), { status: "approved", doc: inv, updatedAt: Date.now() });
  const old = await getDocs(query(sub("priceHistory"), where("invoiceId", "==", scan.id)));
  old.forEach((d) => b.delete(d.ref));
  inv.lines.forEach((l, i) => {
    if (!l.itemName) return;
    const k = norm(l.itemName);
    let p = all.find((x) => norm(x.name) === k || x.aliases.some((a) => norm(a) === k));
    if (!p) { p = { id: crypto.randomUUID(), name: l.itemName, aliases: [] }; all.push(p); }
    // What the machine read for this row: the printed name if a correction was applied, else the machine's name.
    const was = String(l.rawName ?? scan.doc?.lines?.[i]?.itemName ?? raw.lines?.[i]?.itemName ?? "");
    if (was && norm(was) !== k && !p.aliases.some((a) => norm(a) === norm(was))) p.aliases.push(was); // learn from the fix
    b.set(ref("products", p.id), p);
    if (l.lineType === "sale" && l.unitPrice != null)
      b.set(doc(sub("priceHistory")), { productId: p.id, name: p.name, supplier: inv.supplier, date: inv.date, unitPrice: l.unitPrice, currency: inv.currency, invoiceId: scan.id });
  });
  await b.commit();
}
export const invoices = async () => (await getDocs(sub("invoices"))).docs.map((d) => d.data() as Invoice);
/** An approved invoice with the same supplier + number, other than this one. */
// shortcut: scans all invoices in the room client-side; fine for a shop's few hundred, store a dupKey field + query when it grows.
export async function findDuplicate(id: string, supplier: string, number: string) {
  const k = dupKey(supplier, number);
  return k ? (await invoices()).find((i) => i.id !== id && dupKey(i.supplier, i.invoiceNumber) === k) : undefined;
}
export const unapprove = (id: string) => Promise.all([deleteDoc(ref("invoices", id)), patchScan(id, { status: "needs_review" })]);

// ---- questions (chat memory)
export interface Q { id: string; q: string; answer?: string; source?: string; status: "pending" | "answering" | "done" | "error"; createdAt: number;
  citations?: import("./docs").Citation[]; confidence?: string; notFound?: boolean; followUps?: string[]; ms?: number }
export const watchQuestions = (cb: (q: Q[]) => void) =>
  onSnapshot(query(sub("questions"), orderBy("createdAt", "desc"), limit(20)), (s) => cb(s.docs.map((d) => d.data() as Q)));
export async function ask(q: string) { const id = crypto.randomUUID(); await setDoc(ref("questions", id), { id, q, status: "pending", createdAt: Date.now() }); return id; }
export const patchQ = (id: string, p: Partial<Q>) => updateDoc(ref("questions", id), p as any);
export const claimQ = (id: string) => runTransaction(db, async (t) => {
  const s = await t.get(ref("questions", id));
  if (s.data()?.status !== "pending") return false;
  t.update(ref("questions", id), { status: "answering" }); return true;
});

/** Counts for the trust label and stats row. */
export function summary(d: Invoice | Scan["doc"]) {
  if (!d) return { verified: 0, flagged: 0 };
  validate(d);
  const flagged = d.lines.filter((l) => l.bad).length;
  return { verified: d.lines.length - flagged, flagged };
}
