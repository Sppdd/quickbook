export type Source = "on-device" | "cloud";
export interface Line {
  itemCode: string; itemName: string; unit: string;
  quantity: number | null; unitPrice: number | null; lineTotal: number | null;
  lineType: "sale" | "return";
  bad?: boolean; // flagged by validation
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
