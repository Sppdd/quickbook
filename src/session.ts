// Live session status shared by the top bar and the Scan screen.
import { others, role } from "./room";

/** This device's on-device model state, as Chrome reports it ("available", "downloadable", …, or "unsupported"). */
export const dev = { state: "unsupported" };

const nanoText: Record<string, string> = {
  available: "Gemini Nano ready: invoices are read on the laptop",
  downloadable: "Gemini Nano not downloaded yet: reads use the cloud",
  downloading: "Gemini Nano downloading: reads use the cloud for now",
};
/** What the phone should know about the laptop session. */
export function laptopStatus() {
  const l = others().find((p) => p.role === "laptop");
  if (!l) return { on: false, title: "Laptop offline", detail: "Photos are kept and read in the cloud after 15 s. Open QuickBook on your laptop to read them privately on-device." };
  return { on: true, title: `Connected to ${l.name}`, detail: nanoText[l.nano] ?? "On-device model unavailable there: reads use the cloud", nano: l.nano === "available" };
}
/** What the laptop should know about connected phones. */
export const phones = () => others().filter((p) => p.role === "phone");
export const isLaptop = () => role === "laptop";
