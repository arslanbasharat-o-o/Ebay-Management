"use client";

import * as React from "react";
import { formatDisplayValue } from "@/lib/ui/display-labels";
import { cn } from "@/lib/utils";

export type RmaStatus =
  | "DRAFT"
  | "ACCEPTED"
  | "AWAITING_SHIPMENT"
  | "IN_TRANSIT"
  | "DELIVERED_AWAITING_PHYSICAL_RECEIPT"
  | "RECEIVED"
  | "INSPECTION_IN_PROGRESS"
  | "AWAITING_SUPPLIER_APPROVAL"
  | "REQUIRE_NEW_CHECKIN_IMAGES"
  | "AWAITING_DISPOSITION_APPROVAL"
  | "APPROVED_FOR_PROCESSING"
  | "PROCESSING"
  | "COMPLETED"
  | "CANCELLED";

const STATUS_CONFIG: Record<
  RmaStatus,
  { label: string; dot: string; text?: string }
> = {
  DRAFT: {
    label: "Draft",
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
  },
  ACCEPTED: {
    label: "Accepted",
    dot: "bg-info",
    text: "text-foreground",
  },
  AWAITING_SHIPMENT: {
    label: "Waiting for shipment",
    dot: "bg-muted-foreground",
    text: "text-muted-foreground",
  },
  IN_TRANSIT: {
    label: "On the way",
    dot: "bg-info",
    text: "text-foreground",
  },
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: {
    label: "Ready to check in",
    dot: "bg-warning",
    text: "text-foreground",
  },
  RECEIVED: {
    label: "Checked in",
    dot: "bg-info",
    text: "text-foreground",
  },
  INSPECTION_IN_PROGRESS: {
    label: "Being checked",
    dot: "bg-info",
    text: "text-foreground",
  },
  REQUIRE_NEW_CHECKIN_IMAGES: {
    label: "Require New Check-in Images",
    dot: "bg-warning",
    text: "text-foreground",
  },
  AWAITING_DISPOSITION_APPROVAL: {
    label: "Decision needed",
    dot: "bg-warning",
    text: "text-foreground",
  },
  AWAITING_SUPPLIER_APPROVAL: {
    label: "Waiting for admin approval",
    dot: "bg-warning",
    text: "text-foreground",
  },
  APPROVED_FOR_PROCESSING: {
    label: "Decision approved",
    dot: "bg-success",
    text: "text-foreground",
  },
  PROCESSING: {
    label: "Processing",
    dot: "bg-info",
    text: "text-foreground",
  },
  COMPLETED: {
    label: "Completed",
    dot: "bg-success",
    text: "text-foreground",
  },
  CANCELLED: {
    label: "Canceled",
    dot: "bg-destructive",
    text: "text-muted-foreground",
  },
};

export function RmaStatusBadge({
  status,
  className,
}: {
  status: RmaStatus | string;
  className?: string;
}) {
  const config = STATUS_CONFIG[status as RmaStatus] || {
    label: formatDisplayValue(status),
    dot: "bg-muted-foreground",
    text: "text-foreground",
  };

  return (
    <span
      className={cn(
        "inline-flex items-center text-xs font-medium whitespace-nowrap",
        config.text,
        className
      )}
    >
      {config.label}
    </span>
  );
}
