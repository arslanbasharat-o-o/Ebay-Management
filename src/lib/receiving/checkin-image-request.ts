export const CHECKIN_IMAGE_REQUEST_PRESETS = [
  { id: "SERIAL_TAG", label: "Serial tag" },
  { id: "PACKAGING", label: "Packaging" },
  { id: "DEFECT_CLOSEUP", label: "Defect close-up" },
  { id: "ALL_ANGLES", label: "All angles" },
] as const;

export type CheckinImageRequestPresetId =
  (typeof CHECKIN_IMAGE_REQUEST_PRESETS)[number]["id"];

export const CHECKIN_IMAGE_REQUEST_PRESET_IDS: readonly CheckinImageRequestPresetId[] =
  CHECKIN_IMAGE_REQUEST_PRESETS.map((preset) => preset.id);

export const CHECKIN_IMAGE_REQUEST_PRESET_LABELS: Record<string, string> =
  Object.fromEntries(
    CHECKIN_IMAGE_REQUEST_PRESETS.map((preset) => [preset.id, preset.label])
  );

export const CHECKIN_IMAGE_ELIGIBLE_SOURCE_STATUSES = [
  "RECEIVED",
  "INSPECTION_IN_PROGRESS",
  "AWAITING_DISPOSITION_APPROVAL",
] as const;

export const CHECKIN_IMAGE_REQUEST_REASON = "New check-in images requested";
export const CHECKIN_IMAGE_SUBMISSION_REASON = "New check-in images submitted";

export interface CheckinImageRequestMetadata {
  type?: string;
  returnToStatus?: string;
  presets?: string[];
  note?: string | null;
}

export interface CheckinImageRequestDetails {
  id: string;
  createdAt: string | Date;
  actorName: string;
  returnToStatus: string;
  presets: string[];
  presetLabels: string[];
  note: string | null;
}

export function normalizeCheckinImagePresets(
  presets?: readonly string[] | null
): CheckinImageRequestPresetId[] {
  if (!Array.isArray(presets)) return [];
  const allowed = new Set<string>(CHECKIN_IMAGE_REQUEST_PRESET_IDS);
  const seen = new Set<CheckinImageRequestPresetId>();
  const normalized: CheckinImageRequestPresetId[] = [];
  for (const raw of presets) {
    const candidate = typeof raw === "string" ? raw.trim().toUpperCase() : "";
    if (allowed.has(candidate) && !seen.has(candidate as CheckinImageRequestPresetId)) {
      const id = candidate as CheckinImageRequestPresetId;
      seen.add(id);
      normalized.push(id);
    }
  }
  return normalized;
}

export function formatCheckinImageRequestPresets(
  presets?: readonly string[] | null
): string[] {
  return normalizeCheckinImagePresets(presets).map(
    (id) => CHECKIN_IMAGE_REQUEST_PRESET_LABELS[id] || id
  );
}

export function formatCheckinImageRequestNotes(
  presets?: readonly string[] | null,
  note?: string | null
): string | null {
  const labels = formatCheckinImageRequestPresets(presets);
  const trimmedNote = note?.trim() || "";
  if (labels.length > 0 && trimmedNote) {
    return `${labels.join(", ")} — ${trimmedNote}`;
  }
  if (labels.length > 0) {
    return labels.join(", ");
  }
  return trimmedNote || null;
}

export function canRequestNewCheckinImages(record: {
  status?: string | null;
  intakePath?: string | null;
  receivingSessions?: unknown[] | null;
} | null | undefined): boolean {
  if (!record?.status) return false;
  if (record.intakePath && record.intakePath !== "WAREHOUSE") return false;
  if (
    !(CHECKIN_IMAGE_ELIGIBLE_SOURCE_STATUSES as readonly string[]).includes(
      record.status
    )
  ) {
    return false;
  }
  if (Array.isArray(record.receivingSessions)) {
    return record.receivingSessions.length > 0;
  }
  return true;
}

export function getLatestCheckinImageRequest(
  statusHistory?: Array<{
    id: string;
    newStatus: string;
    notes?: string | null;
    metadata?: unknown;
    createdAt: string | Date;
    actor?: { name?: string | null; email?: string | null } | null;
  }> | null
): CheckinImageRequestDetails | null {
  if (!Array.isArray(statusHistory) || statusHistory.length === 0) return null;

  const sorted = [...statusHistory].sort(
    (left, right) =>
      new Date(right.createdAt).getTime() - new Date(left.createdAt).getTime()
  );

  const entry = sorted.find(
    (item) => item.newStatus === "REQUIRE_NEW_CHECKIN_IMAGES"
  );
  if (!entry) return null;

  const meta =
    entry.metadata && typeof entry.metadata === "object"
      ? (entry.metadata as CheckinImageRequestMetadata)
      : {};
  const presets = normalizeCheckinImagePresets(meta.presets);
  const metaNote = typeof meta.note === "string" ? meta.note.trim() : "";
  const fallbackNote = !metaNote && presets.length === 0 ? entry.notes?.trim() || "" : "";

  return {
    id: entry.id,
    createdAt: entry.createdAt,
    actorName: entry.actor?.name || entry.actor?.email || "eBay team",
    returnToStatus:
      typeof meta.returnToStatus === "string" &&
      (CHECKIN_IMAGE_ELIGIBLE_SOURCE_STATUSES as readonly string[]).includes(
        meta.returnToStatus
      )
        ? meta.returnToStatus
        : "AWAITING_DISPOSITION_APPROVAL",
    presets,
    presetLabels: formatCheckinImageRequestPresets(presets),
    note: metaNote || fallbackNote || null,
  };
}
