/** Rank buckets for map grids, shared by the scan page and the client report. Always shown with a label, never color alone. */
export const BUCKETS = [
  { key: "top3", label: "Top 3", color: "#2F9E44", test: (r: number | null) => r !== null && r <= 3 },
  { key: "mid", label: "4 to 10", color: "#E0A100", test: (r: number | null) => r !== null && r > 3 && r <= 10 },
  { key: "low", label: "11 to 20", color: "#E8590C", test: (r: number | null) => r !== null && r > 10 },
  { key: "none", label: "Not in top 20", color: "#C92A2A", test: (r: number | null) => r === null },
] as const;

export type GridPoint = { lat: number; lng: number; rank: number | null };

export function bucketCounts(grid: GridPoint[]) {
  return BUCKETS.map((b) => ({ key: b.key, label: b.label, color: b.color, n: grid.filter((g) => b.test(g.rank)).length }));
}
