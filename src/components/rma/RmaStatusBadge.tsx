"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";
import { formatDisplayValue } from "@/lib/ui/display-labels";

export type RmaStatus =
  | "DRAFT"
  | "ACCEPTED"
  | "AWAITING_SHIPMENT"
  | "IN_TRANSIT"
  | "DELIVERED_AWAITING_PHYSICAL_RECEIPT"
  | "RECEIVED"
  | "INSPECTION_IN_PROGRESS"
  | "AWAITING_DISPOSITION_APPROVAL"
  | "APPROVED_FOR_PROCESSING"
  | "PROCESSING"
  | "COMPLETED"
  | "CANCELLED";

const STATUS_CONFIG: Record<
  RmaStatus,
  { label: string; className: string }
> = {
  DRAFT: {
    label: "Draft",
    className: "bg-muted text-muted-foreground border-border",
  },
  ACCEPTED: {
    label: "Accepted",
    className: "bg-info/10 text-info border-info/20",
  },
  AWAITING_SHIPMENT: {
    label: "Waiting for shipment",
    className: "bg-muted text-muted-foreground border-border",
  },
  IN_TRANSIT: {
    label: "On the way",
    className: "bg-info/10 text-info border-info/20",
  },
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: {
    label: "Ready to check in",
    className: "bg-warning/10 text-warning border-warning/20",
  },
  RECEIVED: {
    label: "Checked in",
    className: "bg-info/10 text-info border-info/20",
  },
  INSPECTION_IN_PROGRESS: {
    label: "Being checked",
    className: "bg-info/10 text-info border-info/20",
  },
  AWAITING_DISPOSITION_APPROVAL: {
    label: "Waiting for approval",
    className: "bg-warning/10 text-warning border-warning/20",
  },
  APPROVED_FOR_PROCESSING: {
    label: "Approved",
    className: "bg-success/10 text-success border-success/20",
  },
  PROCESSING: {
    label: "In progress",
    className: "bg-info/10 text-info border-info/20",
  },
  COMPLETED: {
    label: "Complete",
    className: "bg-success/10 text-success border-success/20",
  },
  CANCELLED: {
    label: "Canceled",
    className: "bg-destructive/10 text-destructive border-destructive/20",
  },
};

export function RmaStatusBadge({ status }: { status: RmaStatus | string }) {
  const config = STATUS_CONFIG[status as RmaStatus] || {
    label: formatDisplayValue(status),
    className: "bg-muted text-muted-foreground border-border",
  };

  return (
    <Badge variant="outline" className={`rounded-md font-medium ${config.className}`}>
      {config.label}
    </Badge>
  );
}
