// Frames drawn here surround native webviews placed by src-tauri/src/state.rs.
// The constants and `cells` must stay identical to the ones there.
export const SIDEBAR = 264;
export const RAIL = 64;
export const BANNER = 48;
export const HEADER = 34;
export const GAP = 6;

export type Cell = { x: number; y: number; w: number; h: number };

const ROWS = [[], [1], [2], [2, 1], [2, 2], [3, 2], [3, 3], [3, 2, 2], [3, 3, 2], [3, 3, 3]];

function split(length: number, n: number, ratio: number) {
  const room = length - GAP * (n - 1);
  const edge = (i: number) =>
    i === 0 ? 0 : i === n ? room : Math.round(room * (n === 2 ? ratio : i / n));
  return Array.from({ length: n }, (_, i) => ({ at: edge(i) + GAP * i, size: edge(i + 1) - edge(i) }));
}

export function cells(count: number, w: number, h: number, rx: number, ry: number): Cell[] {
  const rows = ROWS[Math.min(count, 9)];
  if (rows.length === 0) return [];
  // Only grids of up to four can be resized.
  const [x, y] = count > 4 ? [0.5, 0.5] : [rx, ry];
  return split(h, rows.length, y).flatMap((row, i) =>
    split(w, rows[i], x).map((col) => ({ x: col.at, y: row.at, w: col.size, h: row.size })),
  );
}
