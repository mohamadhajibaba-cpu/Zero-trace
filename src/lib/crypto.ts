import "server-only";
import { createCipheriv, createDecipheriv, createHash, randomBytes, timingSafeEqual } from "crypto";

/**
 * Server-side credential encryption.
 *
 * Keys are encrypted with AES-256-GCM before they touch PostgreSQL. The
 * encryption secret is derived from APP_SECRET when present, otherwise from
 * DATABASE_URL so an existing deployment keeps working without extra config.
 * Nothing here is ever imported by client code.
 */

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;

function secret(material = process.env.APP_SECRET || process.env.DATABASE_URL || "rich-wallet-scanner-development-secret"): Buffer {
  return createHash("sha256").update(material).digest();
}

export function encryptSecret(plaintext: string): string {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, secret(), iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString("base64")}:${tag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(payload: string): string {
  try {
    const [version, ivB64, tagB64, dataB64] = payload.split(":");
    if (version !== "v1" || !ivB64 || !tagB64 || !dataB64) {
      throw new Error("Unsupported credential format");
    }
    const iv = Buffer.from(ivB64, "base64");
    const tag = Buffer.from(tagB64, "base64");
    const data = Buffer.from(dataB64, "base64");
    for (const key of [secret(), ...(process.env.APP_SECRET && process.env.DATABASE_URL ? [secret(process.env.DATABASE_URL)] : [])]) {
      try { const decipher = createDecipheriv(ALGORITHM, key, iv); decipher.setAuthTag(tag); return Buffer.concat([decipher.update(data), decipher.final()]).toString("utf8"); } catch {}
    }
    throw new Error("Invalid credential");
  } catch {
    throw new Error("Stored provider credential could not be decrypted");
  }
}

export function maskSecret(value: string): string {
  if (!value) return "";
  if (value.length <= 6) return `${value.slice(0, 2)}••••`;
  return `${value.slice(0, 4)}••••${value.slice(-4)}`;
}

/** Constant-time comparison used by the provider test endpoint. */
export function safeEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a);
  const bb = Buffer.from(b);
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}
