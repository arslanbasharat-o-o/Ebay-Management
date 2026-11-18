import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { integrationSettings } from "@/lib/db/schema";
import { decryptIntegrationSecret, encryptIntegrationSecret } from "@/lib/settings/integration-secret";

const SETTING_KEY = "17track.api_key";

export async function get17TrackApiKey(): Promise<string | null> {
  const [saved] = await db
    .select({ encryptedValue: integrationSettings.encryptedValue })
    .from(integrationSettings)
    .where(eq(integrationSettings.settingKey, SETTING_KEY))
    .limit(1);

  if (saved) return decryptIntegrationSecret(saved.encryptedValue);

  const environmentKey = (process.env.TRACKING_17TRACK_API_KEY || process.env["17TRACK_API_KEY"])?.trim();
  return environmentKey || null;
}

export async function is17TrackConfigured(): Promise<boolean> {
  return Boolean(await get17TrackApiKey());
}

export async function save17TrackApiKey(apiKey: string, userId: string): Promise<void> {
  const encryptedValue = encryptIntegrationSecret(apiKey);
  const updatedAt = new Date();

  await db
    .insert(integrationSettings)
    .values({
      settingKey: SETTING_KEY,
      encryptedValue,
      updatedBy: userId,
      updatedAt,
    })
    .onConflictDoUpdate({
      target: integrationSettings.settingKey,
      set: { encryptedValue, updatedBy: userId, updatedAt },
    });
}
