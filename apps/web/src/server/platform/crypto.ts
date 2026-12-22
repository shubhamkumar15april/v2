import "server-only";
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";

export function id(prefix: string): string {
  return `${prefix}_${randomUUID().replaceAll("-", "")}`;
}
export function token(): string {
  return randomBytes(32).toString("base64url");
}
export function hash(raw: string): string {
  return createHash("sha256").update(raw).digest("hex");
}
export function safeEqual(left: string, right: string): boolean {
  const a = Buffer.from(left);
  const b = Buffer.from(right);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function secret(): string {
  const value = process.env.FORGE_APP_SECRET;
  if (!value || Buffer.from(value, "base64url").length !== 32) {
    throw new Error("FORGE_APP_SECRET must contain 32 base64url-encoded random bytes");
  }
  return value;
}

export function signature(value: string): string {
  return createHmac("sha256", Buffer.from(secret(), "base64url")).update(value).digest("base64url");
}
