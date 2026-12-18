import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { resolve } from "node:path";
import { readConfigFile, writeConfigFile, type ServerConfig } from "../config.js";

export const SANDBOX_DAILY_GLOBAL_LIMIT = 120;
export const SANDBOX_DAILY_GLOBAL_GROWTH_LIMIT = 500;
export const SANDBOX_DAILY_KEY_LIMIT = 20;
export const SANDBOX_DAILY_GROWTH_KEY_LIMIT = 100;
export const SANDBOX_MAX_INPUT_CHARS = 6000;

export type SandboxKey = NonNullable<ServerConfig["sandboxApiKeys"]>[number];

export function sandboxDay(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

function keys(): SandboxKey[] {
  const value = readConfigFile().sandboxApiKeys;
  return Array.isArray(value) ? value.filter((item) => item && typeof item.id === "string" && typeof item.hash === "string") : [];
}

function save(next: SandboxKey[]): void {
  writeConfigFile({ sandboxApiKeys: next });
}

function digest(secret: string): Buffer {
  return createHash("sha256").update(secret).digest();
}

export function sandboxKeyLimit(key: SandboxKey): number {
  return key.tier === "growth" ? SANDBOX_DAILY_GROWTH_KEY_LIMIT : SANDBOX_DAILY_KEY_LIMIT;
}

export function publicSandboxKey(key: SandboxKey) {
  const day = sandboxDay();
  const requestsToday = key.usageDate === day ? key.requestsToday : 0;
  const limit = sandboxKeyLimit(key);
  return {
    id: key.id,
    label: key.label,
    kind: key.kind || "agent",
    createdAt: key.createdAt,
    revoked: !!key.revokedAt,
    revokedAt: key.revokedAt,
    revokedReason: key.revokedReason,
    tier: key.tier,
    dailyLimit: limit,
    requestsToday,
    remainingToday: Math.max(0, limit - requestsToday),
    lastUsedAt: key.lastUsedAt,
    reviewAvailable: key.reviewDate !== day,
  };
}

export function listSandboxKeys() {
  return keys().map(publicSandboxKey);
}

export function createSandboxKey(label: string, projectPath: string, kind: "agent" | "web" = "agent") {
  const normalizedLabel = label.trim().replace(/[\u0000-\u001f\u007f]/g, "").slice(0, 64);
  if (!normalizedLabel) throw new Error("Add a label so you can recognize this key later.");
  const current = keys();
  if (current.filter((item) => !item.revokedAt).length >= 25) throw new Error("Revoke an unused key before creating another. Spyro allows up to 25 active sandbox keys.");
  const secret = `${kind === "web" ? "spyro_web" : "spyro_sbx"}_${randomBytes(32).toString("base64url")}`;
  const key: SandboxKey = {
    id: randomBytes(12).toString("hex"),
    label: normalizedLabel,
    kind,
    hash: digest(secret).toString("hex"),
    createdAt: Date.now(),
    tier: "standard",
    usageDate: sandboxDay(),
    requestsToday: 0,
    overLimitAttempts: 0,
    projectPath: resolve(projectPath),
  };
  save([...current, key]);
  return { key: publicSandboxKey(key), secret };
}

export function revokeSandboxKey(id: string, reason = "revoked by user"): boolean {
  const all = keys();
  const key = all.find((item) => item.id === id);
  if (!key) return false;
  if (!key.revokedAt) {
    key.revokedAt = Date.now();
    key.revokedReason = reason;
    save(all);
  }
  return true;
}

export function findSandboxKey(secret: string): SandboxKey | undefined {
  if (!/^(?:spyro_sbx_|spyro_web_)/.test(secret)) return undefined;
  const suppliedHash = digest(secret);
  for (const key of keys()) {
    const storedHash = Buffer.from(key.hash, "hex");
    if (storedHash.length === suppliedHash.length && timingSafeEqual(storedHash, suppliedHash)) return key;
  }
  return undefined;
}

export type ReserveResult =
  | { ok: true; key: SandboxKey; remaining: number }
  | { ok: false; status: 401 | 403 | 429; error: string };

/** Reserve quota synchronously before model I/O so parallel calls cannot race past the cap. */
export function reserveSandboxRequest(secret: string): ReserveResult {
  const all = keys();
  const key = findSandboxKey(secret);
  if (!key) return { ok: false, status: 401, error: "This Spyro sandbox key is invalid." };
  if (key.revokedAt) return { ok: false, status: 403, error: "This Spyro sandbox key was revoked. Create a new key in Spyro Settings." };
  const day = sandboxDay();
  const global = readConfigFile().sandboxGlobalUsage;
  const globalRequests = global?.date === day ? global.requests : 0;
  const keyLimit = sandboxKeyLimit(key);
  const hasGrowthKey = all.some((item) => !item.revokedAt && item.tier === "growth");
  const globalLimit = hasGrowthKey ? SANDBOX_DAILY_GLOBAL_GROWTH_LIMIT : SANDBOX_DAILY_GLOBAL_LIMIT;
  const currentRequests = key.usageDate === day ? key.requestsToday : 0;
  if (currentRequests >= keyLimit || globalRequests >= globalLimit) {
    key.overLimitAttempts = (key.usageDate === day ? key.overLimitAttempts : 0) + 1;
    if (key.overLimitAttempts >= 5) {
      key.revokedAt = Date.now();
      key.revokedReason = "automatically revoked after repeated requests beyond the daily sandbox limit";
    }
    writeConfigFile({ sandboxApiKeys: all, sandboxGlobalUsage: { date: day, requests: globalRequests } });
    return { ok: false, status: 429, error: key.revokedAt ? "Spyro automatically revoked this key after repeated requests beyond the daily limit. Create a new key in Spyro Settings." : `Daily sandbox limit reached (${Math.min(keyLimit, globalLimit)} calls per key). Limits reset at 00:00 UTC.` };
  }
  key.usageDate = day;
  key.requestsToday = currentRequests + 1;
  key.overLimitAttempts = 0;
  key.lastUsedAt = Date.now();
  const remaining = Math.max(0, keyLimit - key.requestsToday);
  writeConfigFile({ sandboxApiKeys: all, sandboxGlobalUsage: { date: day, requests: globalRequests + 1 } });
  return { ok: true, key, remaining };
}

export function grantSandboxGrowth(id: string, projectPath: string): boolean {
  const all = keys();
  const key = all.find((item) => item.id === id && !item.revokedAt && item.projectPath === resolve(projectPath));
  if (!key) return false;
  key.tier = "growth";
  save(all);
  return true;
}

export function reserveSandboxProjectReview(id: string, projectPath: string): { ok: true } | { ok: false; status: 403 | 404 | 429; error: string } {
  const all = keys();
  const key = all.find((item) => item.id === id);
  if (!key) return { ok: false, status: 404, error: "Sandbox key not found." };
  if (key.revokedAt) return { ok: false, status: 403, error: "This sandbox key has been revoked." };
  if (key.projectPath !== resolve(projectPath)) return { ok: false, status: 403, error: "Spyro can review this key only from the project where it was created." };
  const day = sandboxDay();
  if (key.reviewDate === day) return { ok: false, status: 429, error: "This key has already had a project review today." };
  const global = readConfigFile().sandboxGlobalReviewUsage;
  const reviews = global?.date === day ? global.reviews : 0;
  if (reviews >= 3) return { ok: false, status: 429, error: "Spyro's project-review limit is 3 per day. Try again after the UTC reset." };
  key.reviewDate = day;
  key.reviewedAt = Date.now();
  writeConfigFile({ sandboxApiKeys: all, sandboxGlobalReviewUsage: { date: day, reviews: reviews + 1 } });
  return { ok: true };
}
