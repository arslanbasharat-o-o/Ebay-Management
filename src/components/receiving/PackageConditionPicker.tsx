"use client";

import * as React from "react";
import { type PackageCondition } from "@/lib/receiving/session";
import { CheckCircle2, AlertTriangle, Droplets, Package, ShieldAlert } from "lucide-react";

interface PackageConditionPickerProps {
  value: PackageCondition;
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
    description: "Good exterior condition, seals unbroken",
    icon: CheckCircle2,
    variant: "default",
  },
  {
    value: "DAMAGED",
    label: "Damaged / Crushed",
    description: "Box crushed, punctured or dented",
    icon: AlertTriangle,
    variant: "destructive",
  },
  {
    value: "TORN",
    label: "Torn Box",
    description: "Carton torn or partially exposed",
    icon: ShieldAlert,
    variant: "warning",
  },
  {
    value: "OPENED_TAPED",
    label: "Opened & Re-taped",
    description: "Secondary tape or resealed parcel",
    icon: Package,
    variant: "warning",
  },
  {
    value: "WATER_DAMAGE",
    label: "Water Damaged",
    description: "Moisture, water stains, damp carton",
    icon: Droplets,
    variant: "destructive",
  },
  {
    value: "OTHER",
    label: "Other Condition",
    description: "Unusual packaging or irregular condition",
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
    <div className="grid grid-cols-2 md:grid-cols-3 gap-2">
      {CONDITIONS.map((cond) => {
        const isSelected = value === cond.value;
        const Icon = cond.icon;

        return (
          <button
            key={cond.value}
            type="button"
            disabled={disabled}
            onClick={() => onChange(cond.value)}
            className={`p-3 rounded-md border text-left flex flex-col gap-1 transition-colors ${
              isSelected
                ? "border-primary bg-primary/10 ring-1 ring-primary"
                : "border-border hover:bg-muted/50"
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
              <span className="text-xs font-semibold">{cond.label}</span>
            </div>
            <span className="text-[11px] text-muted-foreground line-clamp-2">
              {cond.description}
            </span>
          </button>
        );
      })}
    </div>
  );
}
