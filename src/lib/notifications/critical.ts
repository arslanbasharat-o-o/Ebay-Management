export const CRITICAL_ALERT_TYPES = [
  "SHIPPING_LABEL_CHANGED",
  "SHIPPING_LABEL_REMOVED",
  "SHIPPING_TRACKING_CHANGED",
] as const;

export type CriticalAlertType = (typeof CRITICAL_ALERT_TYPES)[number];

export const CRITICAL_ALERT_TYPE_SET = new Set<string>(CRITICAL_ALERT_TYPES);

export function isCriticalAlertType(type: string): boolean {
  return CRITICAL_ALERT_TYPE_SET.has(type);
}

export interface CriticalAlertItem {
  id: string;
  type: string;
  title: string;
  message: string;
  linkUrl: string | null;
  createdAt: string;
}
