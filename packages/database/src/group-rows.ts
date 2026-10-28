/** Group rows without copying a growing bucket or mutating caller-owned arrays. */
export function groupRowsBy<Row, Key>(rows: readonly Row[], keyFor: (row: Row) => Key): Map<Key, Row[]> {
  const groups = new Map<Key, Row[]>();
  for (const row of rows) {
    const key = keyFor(row);
    const bucket = groups.get(key);
    if (bucket) bucket.push(row);
    else groups.set(key, [row]);
  }
  return groups;
}
