"use client";

import * as React from "react";
import { format } from "date-fns";
import { Clock, User, ArrowRight } from "lucide-react";
import { RmaStatusBadge } from "./RmaStatusBadge";

export interface StatusHistoryItem {
  id: string;
  oldStatus: string | null;
  newStatus: string;
  actor?: { name: string; email: string };
  reason: string;
  notes?: string | null;
  createdAt: string | Date;
}

export function RmaTimeline({ history }: { history: StatusHistoryItem[] }) {
  if (!history || history.length === 0) {
    return <div className="text-sm text-muted-foreground p-4">No status history recorded yet.</div>;
  }

  return (
    <div className="relative pl-6 border-l-2 border-muted space-y-6">
      {history.map((item) => (
        <div key={item.id} className="relative group">
          {/* Timeline node icon */}
          <div className="absolute -left-[31px] top-1 h-4 w-4 rounded-full border-2 border-primary bg-background" />

          <div className="flex flex-col gap-1">
            <div className="flex items-center gap-2 flex-wrap">
              {item.oldStatus && (
                <>
                  <RmaStatusBadge status={item.oldStatus} />
                  <ArrowRight className="h-3 w-3 text-muted-foreground" />
                </>
              )}
              <RmaStatusBadge status={item.newStatus} />
              <span className="text-xs text-muted-foreground flex items-center gap-1 ml-auto">
                <Clock className="h-3 w-3" />
                {format(new Date(item.createdAt), "MMM d, yyyy HH:mm:ss")}
              </span>
            </div>

            <div className="text-sm font-medium mt-1">{item.reason}</div>

            {item.notes && <div className="text-xs text-muted-foreground italic">{item.notes}</div>}

            <div className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
              <User className="h-3 w-3" />
              <span>{item.actor?.name || "System Operator"}</span>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
