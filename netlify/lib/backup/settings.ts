/** Where backups go, and the key that locks them. Backups are off until all of these are set. */
import { z } from "zod";

const Settings = z.object({
  /** Any storage that speaks S3, such as https://<account>.r2.cloudflarestorage.com. */
  BACKUP_ENDPOINT: z.url({ protocol: /^https?$/ }),
  BACKUP_BUCKET: z.string().min(1),
  BACKUP_ACCESS_KEY_ID: z.string().min(1),
  BACKUP_SECRET_ACCESS_KEY: z.string().min(1),
  /** Can only lock. What unlocks is never on the site (docs/backups.md). */
  BACKUP_PUBLIC_KEY: z.string().startsWith("age1"),
});
export type Settings = z.infer<typeof Settings>;

const names = Object.keys(Settings.shape) as (keyof Settings)[];

export const isBackupOn = () => names.some((name) => process.env[name]?.trim());

/** Null when none are set. Names the ones that are wrong, and never shows what they hold. */
export function readSettings(): Settings | null {
  if (!isBackupOn()) return null;
  const given = Object.fromEntries(names.map((name) => [name, process.env[name]?.trim()]));
  const { data, error } = Settings.safeParse(given);
  if (error) {
    const wrong = new Set(error.issues.map(({ path }) => path[0]));
    throw new Error(`These settings are missing or wrong: ${[...wrong].join(", ")}.`);
  }
  return data;
}
