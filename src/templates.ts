export type Rect = [number, number, number, number]; // x, y, w, h as fractions of the page
export interface Template {
  id: string; supplier: string;
  columns: string;  // table columns in reading order (right to left for Arabic), e.g. "lineType,itemName,quantity,unitPrice,lineTotal"
  strips: number;   // table is read in this many horizontal slices
  notes: string;    // free-text rules appended to every prompt for this supplier
  regions: { header?: Rect; table?: Rect; footer?: Rect };
}
const KEY = "receipt-templates-v1";
export const loadTemplates = (): Template[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? "[]"); } catch { return []; } };
export const saveTemplates = (t: Template[]) => localStorage.setItem(KEY, JSON.stringify(t));
export const blankTemplate = (): Template => ({ id: crypto.randomUUID(), supplier: "", columns: "lineType,itemName,quantity,unitPrice,lineTotal", strips: 3, notes: "", regions: {} });
