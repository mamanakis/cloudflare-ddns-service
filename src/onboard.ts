import type { Env, AuditEntry } from "./types";
import { sha256Hex, generateHex, timingSafeEqualString, validatePasswordComplexity } from "./security";

const MAX_PIN_ATTEMPTS = 3;
const AUDIT_TTL_SECONDS = 90 * 86400;
const RECOVERY_MS = 10 * 60 * 1000;
const USERNAME = /^[a-z0-9_-]{2,32}$/;

function jsonResponse(data: unknown, status: number): Response {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}

export async function hasActiveInvite(db: D1Database): Promise<boolean> {
  return Boolean(await db.prepare(
    "SELECT 1 FROM onboarding WHERE pin IS NOT NULL AND expires_at > ? LIMIT 1",
  ).bind(Date.now()).first());
}

export async function writeAuditLog(kv: KVNamespace, entry: AuditEntry): Promise<void> {
  try {
    const key = `audit:${entry.timestamp}:${generateHex(4)}`;
    await kv.put(key, JSON.stringify(entry), { expirationTtl: AUDIT_TTL_SECONDS });
  } catch {
    // Ignore telemetry write errors.
  }
}

// Domain separation keeps the retry verifier from serving as a router token.
// A repeated request can reconstruct its token without storing the token plaintext.
async function makeToken(salt: string, retryKey: string): Promise<string> {
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  let result = "";
  for (let round = 0; result.length < 16; round++) {
    const digest = await sha256Hex(`ddns-token:${salt}:${retryKey}:${round}`);
    for (let i = 0; i < digest.length && result.length < 16; i += 2) {
      const byte = parseInt(digest.slice(i, i + 2), 16);
      if (byte < 248) result += chars[byte % chars.length];
    }
  }
  return result;
}

type Enrollment = {
  invite_id: string | null; pin: string | null; expires_at: number | null;
  salt: string | null; secret_hash: string | null; mode: "token" | "password" | null;
  retry_hash: string | null; retry_until: number | null;
};

export async function handleOnboardSubmit(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const clientIp = request.headers.get("CF-Connecting-IP") || "unknown";
  if (await env.KV.get(`blocked_ip:${clientIp}`) !== null) {
    return jsonResponse({ error: "Access denied." }, 403);
  }
  const raw: unknown = await request.json().catch(() => null);
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    return jsonResponse({ error: "Invalid request payload." }, 400);
  }
  const body = raw as Record<string, unknown>;
  const username = typeof body.username === "string" ? body.username.trim().toLowerCase() : "";
  const pin = typeof body.pin === "string" ? body.pin.trim() : "";
  const mode = body.mode ?? "token";
  const candidateRetryKey = body.retryKey ?? generateHex(32);
  if (!USERNAME.test(username) || !/^\d{8}$/.test(pin) || (mode !== "token" && mode !== "password") ||
      typeof candidateRetryKey !== "string" || !/^[a-f0-9]{64}$/.test(candidateRetryKey)) {
    return jsonResponse({ error: "Invalid username, PIN, mode, or retry key." }, 400);
  }
  const retryKey: string = candidateRetryKey;
  const password = typeof body.password === "string" ? body.password : "";
  const invalid = () => jsonResponse({ error: "Invalid or expired username/PIN." }, 403);
  function audit(event: string) {
    ctx.waitUntil(writeAuditLog(env.KV, {
      timestamp: new Date().toISOString(), event, username, ip: clientIp,
      country: request.headers.get("CF-IPCountry") || "unknown",
      user_agent: request.headers.get("User-Agent") || "unknown",
    }));
  }

  // Legacy accounts remain in KV; all new credential writes use this D1 table.
  const legacy = await env.KV.get(`user:${username}`, "json");
  if (legacy && typeof legacy === "object" && "secret_hash" in legacy) return invalid();
  const db = env.ONBOARD_DB; // Without a replica session, reads and writes use the primary.
  const select = () => db.prepare(
    `SELECT invite_id, pin, expires_at, salt, secret_hash, mode, retry_hash, retry_until
       FROM onboarding WHERE username = ?`,
  ).bind(username).first<Enrollment>();
  const retryHash = await sha256Hex(`ddns-retry:${pin}:${retryKey}`);
  async function recover(row: Enrollment | null): Promise<Response> {
    if (!row?.salt || !row.secret_hash || !row.retry_hash || row.mode !== mode ||
        (row.retry_until ?? 0) <= Date.now() || !timingSafeEqualString(row.retry_hash, retryHash)) return invalid();
    const secret = mode === "token" ? await makeToken(row.salt, retryKey) : password;
    if (!timingSafeEqualString(await sha256Hex(`${row.salt}${secret}`), row.secret_hash)) return invalid();
    return jsonResponse({ username, secret, mode }, 200);
  }
  const row = await select();
  if (row?.secret_hash) return recover(row);
  if (!row?.pin || !row.invite_id || (row.expires_at ?? 0) <= Date.now()) {
    audit("unknown_or_expired_invite");
    return invalid();
  }
  if (!timingSafeEqualString(row.pin, pin)) {
    const failed = await db.prepare(`UPDATE onboarding
      SET attempts = attempts + 1, pin = CASE WHEN attempts + 1 >= ? THEN NULL ELSE pin END
      WHERE username = ? AND invite_id = ? AND expires_at > ? AND pin IS NOT NULL
        AND secret_hash IS NULL AND attempts < ? RETURNING attempts`)
      .bind(MAX_PIN_ATTEMPTS, username, row.invite_id, Date.now(), MAX_PIN_ATTEMPTS)
      .first<{ attempts: number }>();
    if (!failed) return invalid();
    if (failed.attempts >= MAX_PIN_ATTEMPTS) audit("invite_burned_max_attempts");
    return invalid();
  }
  if (mode === "password") {
    const error = validatePasswordComplexity(password);
    if (error) return jsonResponse({ error }, 400);
  }
  const salt = generateHex(16);
  const secret = mode === "token" ? await makeToken(salt, retryKey) : password;
  const hash = await sha256Hex(`${salt}${secret}`);
  const now = Date.now();
  // Consume the matching invite and commit its credential in one guarded SQLite write.
  const redeemed = await db.prepare(`UPDATE onboarding
    SET pin = NULL, expires_at = NULL, salt = ?, secret_hash = ?, mode = ?, retry_hash = ?, retry_until = ?
    WHERE username = ? AND invite_id = ? AND pin = ? AND expires_at > ?
      AND secret_hash IS NULL AND attempts < ? RETURNING username`)
    .bind(salt, hash, mode, retryHash, now + RECOVERY_MS, username, row.invite_id, pin, now, MAX_PIN_ATTEMPTS)
    .first<{ username: string }>();
  if (!redeemed) return recover(await select());
  audit("onboard_success");
  return jsonResponse({ username, secret, mode }, 200);
}