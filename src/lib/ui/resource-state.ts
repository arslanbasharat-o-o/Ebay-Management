export type ResourceLoadState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "ready" }
  | { status: "unavailable"; message?: string }
  | { status: "restricted"; message?: string };

export function getResourceLoadError(state: ResourceLoadState): string | null {
  return state.status === "unavailable" || state.status === "restricted"
    ? state.message ?? null
    : null;
}
