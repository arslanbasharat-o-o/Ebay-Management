// @vitest-environment jsdom
import { describe, expect, it, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { clearStickyState, useStickyState } from "@/lib/ui/use-sticky-state";

describe("useStickyState", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
  });

  it("restores a stored value on remount (refresh)", () => {
    const first = renderHook(() => useStickyState("test.filter", "ALL"));
    act(() => first.result.current[1]("HELD"));
    first.unmount();

    const second = renderHook(() => useStickyState("test.filter", "ALL"));
    expect(second.result.current[0]).toBe("HELD");
  });

  it("keeps the default when nothing is stored", () => {
    const { result } = renderHook(() => useStickyState("test.empty", ""));
    expect(result.current[0]).toBe("");
    expect(window.sessionStorage.getItem("ui:test.empty")).toBeNull();
  });

  it("keeps a saved filter during strict-mode effect replay", () => {
    window.sessionStorage.setItem("ui:test.filter", JSON.stringify("HELD"));
    const { result } = renderHook(() => useStickyState("test.filter", "ALL"), { reactStrictMode: true });
    expect(result.current[0]).toBe("HELD");
    expect(window.sessionStorage.getItem("ui:test.filter")).toBe(JSON.stringify("HELD"));
  });

  it("clears every saved filter when switching sessions", () => {
    window.sessionStorage.setItem("ui:test.first", "first");
    window.sessionStorage.setItem("ui:test.second", "second");
    window.sessionStorage.setItem("other", "keep");
    clearStickyState();
    expect(window.sessionStorage.length).toBe(1);
    expect(window.sessionStorage.getItem("other")).toBe("keep");
  });
});
