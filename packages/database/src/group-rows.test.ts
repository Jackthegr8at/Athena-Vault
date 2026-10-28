import { describe, expect, it } from "vitest";
import { groupRowsBy } from "./group-rows";

describe("groupRowsBy", () => {
  it("preserves first-key order, encounter order, identities and frozen inputs", () => {
    const rows = Object.freeze([
      Object.freeze({ key: "b", value: 1 }), Object.freeze({ key: "a", value: 2 }),
      Object.freeze({ key: "b", value: 3 }), Object.freeze({ key: "a", value: 4 }),
    ]);
    const grouped = groupRowsBy(rows, (row) => row.key);
    expect([...grouped.keys()]).toEqual(["b", "a"]);
    expect(grouped.get("b")).toEqual([rows[0], rows[2]]);
    expect(grouped.get("a")?.[1]).toBe(rows[3]);
    expect(rows.map((row) => row.value)).toEqual([1, 2, 3, 4]);
    expect(groupRowsBy([], () => "empty")).toEqual(new Map());
  });

  it("equals the old spreading implementation on large interleaved fixtures with one key lookup per row", () => {
    const rows = Array.from({ length: 5_000 }, (_, id) => ({ projectId: String(id % 3), id }));
    const reference = new Map<string, typeof rows>();
    for (const row of rows) reference.set(row.projectId, [...(reference.get(row.projectId) ?? []), row]);
    let operations = 0;
    const grouped = groupRowsBy(rows, (row) => { operations++; return row.projectId; });
    expect(grouped).toEqual(reference);
    expect(operations).toBe(rows.length);
    expect(grouped.get("0")?.[0]).toBe(rows[0]);
  });
});
