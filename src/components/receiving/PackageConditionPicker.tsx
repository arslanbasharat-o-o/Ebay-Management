"use client";

import * as React from "react";
import { type PackageCondition } from "@/lib/receiving/session";
import { CheckCircle2, AlertTriangle, Droplets, Package, ShieldAlert } from "lucide-react";

interface PackageConditionPickerProps {
  value: PackageCondition | "";
  onChange: (value: PackageCondition) => void;
  disabled?: boolean;
}

const CONDITIONS: Array<{
  value: PackageCondition;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
  variant: "default" | "warning" | "destructive";
}> = [
  {
    value: "INTACT",
    label: "Intact",
    description: "The package looks good and the seals are intact.",
    icon: CheckCircle2,
    variant: "default",
  },
  {
    value: "DAMAGED",
    label: "Damaged or crushed",
    description: "The box is crushed, punctured, or dented.",
    icon: AlertTriangle,
    variant: "destructive",
  },
  {
    value: "TORN",
    label: "Torn box",
    description: "The box is torn or the contents are partly exposed.",
    icon: ShieldAlert,
    variant: "warning",
  },
  {
    value: "OPENED_TAPED",
    label: "Opened and re-taped",
    description: "The package was opened and taped closed again.",
    icon: Package,
    variant: "warning",
  },
  {
    value: "WATER_DAMAGE",
    label: "Water damaged",
    description: "The box is wet or shows water damage.",
    icon: Droplets,
    variant: "destructive",
  },
  {
    value: "OTHER",
    label: "Other condition",
    description: "The packaging has another issue.",
    icon: Package,
    variant: "warning",
  },
];

export function PackageConditionPicker({
  value,
  onChange,
  disabled = false,
}: PackageConditionPickerProps) {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
      {CONDITIONS.map((cond) => {
        const isSelected = value === cond.value;
        const Icon = cond.icon;

        return (
          <button
            key={cond.value}
            type="button"
            disabled={disabled}
            aria-pressed={isSelected}
            aria-label={`${cond.label}: ${cond.description}`}
            onClick={() => onChange(cond.value)}
            className={`flex flex-col gap-2 rounded-lg border p-4 text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 ${
              isSelected
                ? "border-primary bg-primary/5"
                : "border-border bg-card hover:bg-muted/50"
            } ${disabled ? "opacity-50 cursor-not-allowed" : "cursor-pointer"}`}
          >
            <div className="flex items-center gap-2">
              <Icon
                className={`h-4 w-4 ${
                  cond.variant === "destructive"
                    ? "text-rose-500"
                    : cond.variant === "warning"
                    ? "text-amber-500"
                    : "text-emerald-500"
                }`}
              />
              <span className="text-sm font-medium">{cond.label}</span>
            </div>
            <span className="text-xs text-muted-foreground line-clamp-2">
              {cond.description}
            </span>
          </button>
        );
      })}
    </div>
  );
}
