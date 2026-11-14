"use client";

import * as React from "react";
import { Badge } from "@/components/ui/badge";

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
    className: "bg-slate-100 text-slate-800 border-slate-300 dark:bg-slate-800 dark:text-slate-200",
  },
  ACCEPTED: {
    label: "Accepted",
    className: "bg-blue-100 text-blue-800 border-blue-300 dark:bg-blue-950 dark:text-blue-300",
  },
  AWAITING_SHIPMENT: {
    label: "Awaiting Shipment",
    className: "bg-amber-50 text-amber-800 border-amber-300 dark:bg-amber-950 dark:text-amber-300",
  },
  IN_TRANSIT: {
    label: "In Transit",
    className: "bg-amber-100 text-amber-900 border-amber-400 dark:bg-amber-900 dark:text-amber-200",
  },
  DELIVERED_AWAITING_PHYSICAL_RECEIPT: {
    label: "Delivered (Pending Receipt)",
    className: "bg-purple-100 text-purple-900 border-purple-300 dark:bg-purple-950 dark:text-purple-300",
  },
  RECEIVED: {
    label: "Received in Quarantine",
    className: "bg-indigo-100 text-indigo-900 border-indigo-300 dark:bg-indigo-950 dark:text-indigo-300",
  },
  INSPECTION_IN_PROGRESS: {
    label: "Inspection in Progress",
    className: "bg-cyan-100 text-cyan-900 border-cyan-300 dark:bg-cyan-950 dark:text-cyan-300",
  },
  AWAITING_DISPOSITION_APPROVAL: {
    label: "Awaiting Disposition",
    className: "bg-orange-100 text-orange-900 border-orange-300 dark:bg-orange-950 dark:text-orange-300",
  },
  APPROVED_FOR_PROCESSING: {
    label: "Approved for Processing",
    className: "bg-teal-100 text-teal-900 border-teal-300 dark:bg-teal-950 dark:text-teal-300",
  },
  PROCESSING: {
    label: "Processing",
    className: "bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950 dark:text-emerald-300",
  },
  COMPLETED: {
    label: "Completed",
    className: "bg-green-100 text-green-900 border-green-300 dark:bg-green-950 dark:text-green-300",
  },
  CANCELLED: {
    label: "Cancelled",
    className: "bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950 dark:text-rose-300",
  },
};

export function RmaStatusBadge({ status }: { status: RmaStatus | string }) {
  const config = STATUS_CONFIG[status as RmaStatus] || {
    label: status,
    className: "bg-gray-100 text-gray-800",
  };

  return (
    <Badge variant="outline" className={`font-medium ${config.className}`}>
      {config.label}
    </Badge>
  );
}
