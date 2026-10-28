// @vitest-environment jsdom
import React, { act } from "react";
import { describe, expect, it, vi } from "vitest";
import { click, createDomTestRoot } from "../../test/dom";
import { useDeferredModule } from "./use-dialog-code";

const dom = createDomTestRoot();
function Harness({ load, enabled }: { load: () => Promise<{ label: string }>; enabled: boolean }) {
  const state = useDeferredModule(load, enabled);
  return <div><span>{state.module?.label ?? state.status}</span><button onClick={state.retry}>Retry</button></div>;
}
describe("deferred Investment code", () => {
  it("does not load unopened modules, retries failures and reuses loaded code", async () => {
    const load = vi.fn().mockRejectedValueOnce(new Error("synthetic load failure")).mockResolvedValue({ label: "ready module" });
    await dom.render(<Harness load={load} enabled={false} />);
    expect(load).not.toHaveBeenCalled();
    await dom.render(<Harness load={load} enabled />);
    expect(dom.container.textContent).toContain("error");
    await click(dom.get<HTMLButtonElement>("button"));
    expect(dom.container.textContent).toContain("ready module");
    await dom.render(<Harness load={load} enabled={false} />);
    await dom.render(<Harness load={load} enabled />);
    expect(load).toHaveBeenCalledTimes(2);
  });
  it("ignores module completion after closure and safely reuses the module on reopening", async () => {
    let resolve!: (value: { label: string }) => void;
    const load = vi.fn(() => new Promise<{ label: string }>((done) => { resolve = done; }));
    await dom.render(<Harness load={load} enabled />);
    await dom.render(<Harness load={load} enabled={false} />);
    await act(async () => { resolve({ label: "late module" }); });
    expect(dom.container.textContent).not.toContain("late module");
    await dom.render(<Harness load={load} enabled />);
    expect(dom.container.textContent).toContain("late module");
    expect(load).toHaveBeenCalledOnce();
  });
});
