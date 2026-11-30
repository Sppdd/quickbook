import type { Scan, Source, Status } from "./types";

export const $ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => r.querySelector<T>(s)!;
export const $$ = <T extends HTMLElement = HTMLElement>(s: string, r: ParentNode = document) => [...r.querySelectorAll<T>(s)];
export const esc = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

const STATUS: Record<Status, [string, string]> = {
  queued: ["Queued", "neutral"], reading: ["Reading…", "busy"], escalated: ["Escalated to cloud", "busy"],
  ready: ["Verified", "ok"], needs_review: ["Needs review", "warn"], approved: ["Approved", "ok"], rejected: ["Rejected", "err"], error: ["Error", "err"],
};
export const chip = (s: Status) => `<span class="chip ${STATUS[s][1]}">${STATUS[s][0]}</span>`;
export const srcBadge = (s?: Source, escalated?: boolean) =>
  !s ? "" : `<span class="src ${s === "on-device" ? "dev" : "cloud"}">${s === "on-device" ? "On-device" : escalated ? "Cloud · escalated" : "Cloud"}</span>`;

/** Numbers are stored as Western digits; display follows the user's choice. */
export const arabicDigits = () => localStorage.getItem("qb-digits") === "ar";
export const num = (n: number | null | undefined) =>
  n == null || isNaN(n) ? "" : new Intl.NumberFormat(arabicDigits() ? "ar-IQ" : "en-US", { maximumFractionDigits: 2 }).format(n);
export const secs = (ms = 0) => (ms / 1000).toFixed(1) + " s";
export const totalMs = (s: Scan) => (s.prepMs ?? 0) + (s.stages ?? []).reduce((a, x) => a + x.ms, 0);

export function toast(msg: string, kind: "ok" | "err" | "" = "") {
  const t = document.createElement("div"); t.className = "toast " + kind; t.textContent = msg; t.setAttribute("role", "status");
  document.body.append(t); setTimeout(() => t.remove(), 4000);
}

export function thumbStrip(scans: Scan[], current?: string) {
  if (!scans.length) return `<p class="muted">No scans yet.</p>`;
  return `<div class="strip">${scans.map((s) => `<a class="thumb ${s.id === current ? "on" : ""}" href="#/check/${s.id}" title="${esc(s.doc?.supplier ?? "")}">
    <img src="${esc(s.thumb)}" alt=""><span class="tchips">${chip(s.status)}${srcBadge(s.source, s.escalated)}</span></a>`).join("")}</div>`;
}
