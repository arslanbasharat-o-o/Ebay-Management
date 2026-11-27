// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { refreshWorkflowAlerts, useWorkflowAlerts, workflowFetch } from "@/lib/ui/use-workflow-alerts";
vi.mock("next/navigation", () => ({ usePathname: () => "/inventory" }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const response = (data: unknown, status=200) => ({ ok:status>=200&&status<300, status, json:async()=>data }) as Response;

describe("shared pending-action refresh", () => {
  it("deduplicates requests, refreshes after committed writes, and keeps work dots independent of read state", async () => {
    let data = { counts:{"/shipping":2}, unreadCount:3 };
    let release: (()=>void) | undefined;
    const barrier = new Promise<void>(resolve=>{release=resolve});
    let block=true, active=0, maxActive=0, fail=false;
    const fetch=vi.fn(async (_input:RequestInfo|URL,init?:RequestInit) => {
      if (init?.method === "POST") return response({success:true});
      active++;maxActive=Math.max(maxActive,active);
      try { if(block)await barrier;return fail?response({},503):response(data); }
      finally{active--;}
    });
    vi.stubGlobal("fetch",fetch);
    const first=renderHook(()=>useWorkflowAlerts()), second=renderHook(()=>useWorkflowAlerts());
    act(()=>{refreshWorkflowAlerts();refreshWorkflowAlerts();});
    expect(fetch).toHaveBeenCalledTimes(1);
    await act(async()=>{block=false;release!();await barrier;});
    await waitFor(()=>expect(first.result.current.unreadCount).toBe(3));
    expect(second.result.current.counts["/shipping"]).toBe(2);
    expect(maxActive).toBe(1);
    expect(fetch.mock.calls.length).toBeLessThanOrEqual(2);

    data={counts:{"/shipping":2},unreadCount:0};
    await act(async()=>{await workflowFetch("/api/notifications",{method:"POST"});});
    await waitFor(()=>expect(first.result.current.unreadCount).toBe(0));
    expect(first.result.current.counts["/shipping"]).toBe(2);

    fail=true;await act(async()=>{refreshWorkflowAlerts();});
    expect(first.result.current.counts["/shipping"]).toBe(2);
    fail=false;data={counts:{"/shipping":0},unreadCount:0};
    await act(async()=>{await workflowFetch("/api/shipping/id/dispatch",{method:"POST"});});
    await waitFor(()=>expect(first.result.current.counts["/shipping"]).toBe(0));
  });
  it("pauses while hidden and refreshes as soon as the tab becomes visible", async () => {
    let hidden=true;
    vi.spyOn(document,"hidden","get").mockImplementation(()=>hidden);
    const fetch=vi.fn(async()=>response({counts:{"/inventory":4},unreadCount:1}));vi.stubGlobal("fetch",fetch);
    const hook=renderHook(()=>useWorkflowAlerts());
    expect(fetch).not.toHaveBeenCalled();
    await act(async()=>{hidden=false;document.dispatchEvent(new Event("visibilitychange"));});
    await waitFor(()=>expect(hook.result.current.counts["/inventory"]).toBe(4));
  });
  it("does not refresh alerts after failed writes or external uploads", async () => {
    const fetch=vi.fn(async()=>response({},400));vi.stubGlobal("fetch",fetch);
    const changed=vi.fn();window.addEventListener("workflow:updated",changed);
    try{
      await workflowFetch("/api/shipping",{method:"POST"});
      fetch.mockResolvedValueOnce(response({}));
      await workflowFetch("https://storage.example.test/upload",{method:"PUT"});
      expect(changed).not.toHaveBeenCalled();
    }finally{window.removeEventListener("workflow:updated",changed);}
  });
});
