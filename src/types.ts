export type Source = "on-device" | "cloud";
export interface Line {
  itemCode: string; itemName: string; unit: string;
  quantity: number | null; unitPrice: number | null; lineTotal: number | null;
  lineType: "sale" | "return";
  bad?: boolean; // flagged by validation
  rawName?: string;   // the item name as printed, when a correction was applied
  filled?: string[];  // fields computed from the other two (never printed)
  rawRow?: number;    // index of the source row in the raw transcript
}
export interface Doc {
  id: string; supplier: string; docType: "purchase" | "return" | "statement";
  invoiceNumber: string; date: string; currency: "IQD" | "USD";
  total: number | null; previousBalance: number | null; remainingBalance: number | null;
  lines: Line[]; inferenceSource: Source; needsReview: boolean; image?: string; createdAt: number;
}

export interface KV { label: string; value: string }
/** A receipt dumped as printed: free-form header/footer fields and a table with its own columns. */
export interface Transcript {
  id: string; headerFields: KV[]; columns: string[]; rows: string[][]; footerFields: KV[];
  inferenceSource: Source; image?: string; createdAt: number;
}

export type Status = "queued" | "reading" | "escalated" | "ready" | "needs_review" | "approved" | "rejected" | "error";
export interface Stage { name: string; ms: number; source?: Source; ok?: boolean }
/** One uploaded photo moving through the queue. The image itself lives in scanImages/{id}. */
export interface Scan {
  id: string; status: Status; thumb: string; createdAt: number; updatedAt?: number;
  by?: "laptop" | "phone"; prepMs?: number; warn?: string; forceCloud?: boolean;
  source?: Source; escalated?: boolean; stages?: Stage[]; raw?: string; doc?: Doc; error?: string;
  transcriptJson?: string; // the raw "as printed" copy; JSON because Firestore can't store nested arrays
  plan?: import("./structure").Plan; rejectReason?: string;
}
/** An approved invoice: the corrected doc plus the raw model output kept beside it. */
export interface Invoice extends Doc {
  scanId: string; raw: string; verifiedRows: number; flaggedRows: number; escalated: boolean; approvedAt: number;
}
