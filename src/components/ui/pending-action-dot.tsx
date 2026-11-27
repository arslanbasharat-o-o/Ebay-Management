import * as React from "react";
export function PendingActionDot({ count = 0, label = "pending actions" }: { count?: number; label?: string }) {
  if (count <= 0) return null;
  return <span className="inline-flex shrink-0 items-center" role="img" aria-label={`${count} ${label}`}>
    <span aria-hidden="true" className="size-2 rounded-full bg-destructive" />
  </span>;
}
