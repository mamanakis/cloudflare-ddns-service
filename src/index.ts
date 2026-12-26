export * from "./types";
export * from "./cf-dns";
export * from "./security";
export * from "./onboard";

import type { Env, ServiceConfig } from "./types";
import { ONBOARD_HTML } from "./onboard-html";
import { hasActiveInvite, handleOnboardSubmit } from "./onboard";
import {
  extractCredentials,
  authenticateUserByKey,
  isIpBlocked,
  recordAuthFailure,
} from "./security";
import { isHostAllowed, isValidPublicIp, reconcileDnsIntents, type DnsIntents } from "./cf-dns";

function textResponse(body: string, status: number): Response {
  return new Response(body, {
    status,
    headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
  });
}

function isOnboardRequest(url: URL, env: Env): boolean {
  const host = url.hostname.toLowerCase();
  if (env.ONBOARD_HOST) return host === env.ONBOARD_HOST.toLowerCase();
  const prefix = (env.ONBOARD_PREFIX || "onboard-ddns.").toLowerCase();
  return host.startsWith(prefix);
}

async function resolveZone(hostname: string, env: Env): Promise<string | null> {
  const map = await env.KV.get<Record<string, string>>("zone:map", "json");
  let best = { domain: "", id: env.CF_ZONE_ID || null };
  for (const [domain, id] of Object.entries(map || {})) {
    const clean = domain.trim().toLowerCase().replace(/^\.|\.$/g, "");
    if (clean.length <= best.domain.length) continue;
    if (hostname === clean || hostname.endsWith(`.${clean}`)) best = { domain: clean, id };
  }
  return best.id;
}

export function parseDnsIntents(url: URL, clientIp: string): DnsIntents | null {
  const q = url.searchParams;
  const result: DnsIntents = { A: { action: "preserve" }, AAAA: { action: "preserve" } };
  if (["ip", "ipv6", "myip"].some((key) => q.getAll(key).length > 1)) return null;
  if (q.has("ip") || q.has("ipv6")) {
    if (q.has("myip")) return null;
    for (const [key, type] of [["ip", "A"], ["ipv6", "AAAA"]] as const) {
      const value = q.get(key);
      if (value === null) continue;
      if (value === "") result[type] = { action: "clear" };
      else if (isValidPublicIp(value.trim(), type)) result[type] = { action: "set", ip: value.trim() };
      else return null;
    }
    return result;
  }
  const legacy = q.get("myip");
  const ips = legacy !== null && legacy.trim() !== "" ? legacy.split(",").map((v) => v.trim()) : [clientIp];
  for (const ip of ips) {
    const type = isValidPublicIp(ip, "A") ? "A" : isValidPublicIp(ip, "AAAA") ? "AAAA" : null;
    if (!type || result[type].action !== "preserve") return null;
    result[type] = { action: "set", ip };
  }
  return result;
}

export async function ddnsHandler(
  request: Request,
  env: Env,
  ctx: ExecutionContext
): Promise<Response> {
  const url = new URL(request.url);

  // 1. Domain-Agnostic Onboarding Subdomain (matches onboard-ddns.*)
  if (isOnboardRequest(url, env)) {
    if ((url.pathname === "/" || url.pathname === "/onboard") && request.method === "POST") {
      try {
        return await handleOnboardSubmit(request, env, ctx);
      } catch {
        return Response.json({ error: "Onboarding is temporarily unavailable. Retry with the same fields." }, {
          status: 503, headers: { "Cache-Control": "no-store" },
        });
      }
    }

    if (url.pathname === "/" && request.method === "GET") {
      if (!(await hasActiveInvite(env.ONBOARD_DB).catch(() => false))) {
        return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
      }
      return new Response(ONBOARD_HTML, {
        headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
      });
    }

    return new Response(null, { status: 404, headers: { "Cache-Control": "no-store" } });
  }

  // 2. DDNS Update Endpoint
  if (url.pathname === "/nic/update" || url.pathname === "/") {
    try {
      const clientIp = (request.headers.get("CF-Connecting-IP") || "").trim();
      if (clientIp && (await isIpBlocked(env.KV, clientIp))) {
        return textResponse("badauth", 403);
      }

      const creds = extractCredentials(request, url);
      if (!creds) {
        return new Response("badauth", {
          status: 401,
          headers: { "Content-Type": "text/plain", "WWW-Authenticate": 'Basic realm="DDNS"' },
        });
      }

      const [user, serviceConfig] = await Promise.all([
        authenticateUserByKey(creds, env.KV, env.ONBOARD_DB),
        env.KV.get<ServiceConfig>("config:settings", "json"),
      ]);

      if (!user) {
        if (clientIp) {
          ctx.waitUntil(recordAuthFailure(env.KV, clientIp, `badauth:${creds.username}`, serviceConfig));
        }
        return textResponse("badauth", 403);
      }

      const rawHost = url.searchParams.get("hostname");
      if (!rawHost) return textResponse("notfqdn", 400);
      const hostname = rawHost.trim().toLowerCase().replace(/\.$/, "");

      const zoneId = await resolveZone(hostname, env);
      if (!zoneId || !isHostAllowed(hostname, user, serviceConfig)) {
        return textResponse("nohost", 403);
      }

      const intents = parseDnsIntents(url, clientIp);
      if (!intents) {
        return textResponse("dnserr", 400);
      }

      const result = await reconcileDnsIntents(
        zoneId, env.CF_API_TOKEN, hostname, intents, serviceConfig,
      );
      return textResponse(result.summary, 200);
    } catch {
      return textResponse("911", 502);
    }
  }

  return textResponse("notfound", 404);
}

export default {
  fetch: ddnsHandler,
};