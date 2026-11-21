import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pollReturnTracking } from "@/lib/tracking/poller";

const mocks = vi.hoisted(() => {
  const limit = vi.fn();
  return { key: vi.fn(), lock: vi.fn(), release: vi.fn(), refresh: vi.fn(), limit,
    select: vi.fn(() => ({ from: () => ({ where: () => ({ orderBy: () => ({ limit }) }) }) })) };
});
vi.mock("@/lib/tracking/carrier-tracker", () => ({ get17TrackApiKey: mocks.key, refreshRmaTracking: mocks.refresh }));
vi.mock("@/lib/db", () => ({ db: { select: mocks.select } }));
vi.mock("@/lib/redis", () => ({ redis: { set: mocks.lock, eval: mocks.release } }));

describe("shared tracking worker", () => {
  beforeEach(() => { vi.clearAllMocks(); mocks.key.mockResolvedValue("key"); mocks.lock.mockResolvedValue("OK"); mocks.limit.mockResolvedValue([]); });
  afterEach(() => { vi.useRealTimers(); });
  it("does not poll before a key is configured", async () => {
    mocks.key.mockResolvedValue(null); await pollReturnTracking();
    expect(mocks.lock).not.toHaveBeenCalled(); expect(mocks.select).not.toHaveBeenCalled();
  });
  it("does not start another worker's batch", async () => {
    mocks.lock.mockResolvedValue(null); await pollReturnTracking();
    expect(mocks.select).not.toHaveBeenCalled(); expect(mocks.release).not.toHaveBeenCalled();
  });
  it("bounds work and releases only its own lease", async () => {
    await pollReturnTracking();
    expect(mocks.limit).toHaveBeenCalledWith(10);
    const owner = mocks.lock.mock.calls[0]![1];
    expect(mocks.release).toHaveBeenCalledWith(expect.stringContaining("ARGV[1]"), 1, "tracking:17track:poll-lock", owner);
  });
  it("releases the lease on database failure", async () => {
    mocks.limit.mockRejectedValueOnce(new Error("database unavailable"));
    await expect(pollReturnTracking()).rejects.toThrow("database unavailable");
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });
  it("continues past one failed parcel without dropping the lease", async () => {
    vi.useFakeTimers();
    mocks.limit.mockResolvedValue([{ id: "first" }, { id: "second" }]);
    mocks.refresh.mockRejectedValueOnce(new Error("invalid tracking number")).mockResolvedValueOnce({ success: true });
    const pending = pollReturnTracking();
    await vi.runAllTimersAsync(); await pending;
    expect(mocks.refresh.mock.calls).toEqual([["first"], ["second"]]);
    expect(mocks.release).toHaveBeenCalledTimes(1);
  });
});
