/**
 * The place backups are kept, away from Netlify. It speaks S3, which nearly every storage company
 * does, so moving to another one only takes new settings.
 *
 * It has no way to delete anything. The bucket's own rules do that, and they also stop anyone from
 * deleting or replacing a backup too early (docs/backups.md).
 */
import {
  GetObjectCommand,
  paginateListObjectsV2,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import type { Settings } from "./settings.ts";

export interface Vault {
  /** Every name that starts with this, in order. */
  list(prefix: string): Promise<string[]>;
  put(name: string, bytes: Uint8Array): Promise<void>;
  get(name: string): Promise<Uint8Array>;
}

export function openVault(settings: Settings): Vault {
  const Bucket = settings.BACKUP_BUCKET;
  const client = new S3Client({
    endpoint: settings.BACKUP_ENDPOINT,
    region: "auto",
    forcePathStyle: true,
    credentials: {
      accessKeyId: settings.BACKUP_ACCESS_KEY_ID,
      secretAccessKey: settings.BACKUP_SECRET_ACCESS_KEY,
    },
    // Netlify stops a job after 30 seconds, and one that's stopped can't email me that it failed.
    maxAttempts: 2,
    requestHandler: { connectionTimeout: 3000, requestTimeout: 8000, throwOnRequestTimeout: true },
    // Not every S3 service knows the newer checksums. Every backup is checked when it's unlocked.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });

  return {
    async list(Prefix) {
      const names: string[] = [];
      for await (const page of paginateListObjectsV2({ client }, { Bucket, Prefix })) {
        names.push(...(page.Contents ?? []).map(({ Key }) => Key!));
      }
      return names.sort();
    },
    async put(Key, Body) {
      await client.send(new PutObjectCommand({ Bucket, Key, Body }));
    },
    async get(Key) {
      const { Body } = await client.send(new GetObjectCommand({ Bucket, Key }));
      return Body!.transformToByteArray();
    },
  };
}
