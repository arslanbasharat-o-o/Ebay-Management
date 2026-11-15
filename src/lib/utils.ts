import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { format as formatDate, isValid } from "date-fns";

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

/** Format a date safely; returns a placeholder instead of throwing on bad input. */
export function formatTimestamp(
  value: string | number | Date | null | undefined,
  pattern: string,
  fallback = "—"
): string {
  if (value === null || value === undefined) return fallback;
  const date = value instanceof Date ? value : new Date(value);
  return isValid(date) ? formatDate(date, pattern) : fallback;
}

export function formatCurrency(amount: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(amount);
}
