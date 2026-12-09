export type Segment = { speaker: string; start: number; end: number; text: string };
export type Transcript = { segments: Segment[]; language?: string; durationS?: number };

export type ItemKind = "todo" | "shopping" | "promise" | "decision";
export type ExtractedItem = { kind: ItemKind; text: string; who: string | null; due: string | null; at_s: number | null };
export type Analysis = {
  title: string;
  summary: string;
  mood: string;
  topics: string[];
  items: ExtractedItem[];
};
