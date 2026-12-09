export function clock(s: number | null | undefined): string {
  if (s == null) return "";
  const m = Math.floor(s / 60);
  const sec = Math.floor(s % 60);
  return `${m}:${String(sec).padStart(2, "0")}`;
}
export function timeOf(ms: number, tz: string): string {
  return new Date(ms).toLocaleTimeString("en-IN", { timeZone: tz, hour: "2-digit", minute: "2-digit" });
}
export const KIND_LABEL: Record<string, string> = {
  todo: "To-do",
  shopping: "Shopping",
  promise: "Promise",
  decision: "Decision",
};
