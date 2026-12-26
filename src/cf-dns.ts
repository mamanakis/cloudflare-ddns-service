import type { UserRule, ServiceConfig, CloudflareDnsRecord, CloudflareListResponse } from "./types";

export function isHostAllowed(
  hostname: string,
  user: UserRule,
  serviceConfig?: ServiceConfig | null
): boolean {
  const target = hostname.toLowerCase();
  const labels = target.split(".");

  if (labels.some((label) => label.startsWith("_"))) return false;

  const blockList = serviceConfig?.block_list ?? [];
  if (blockList.length > 0) {
    const subPrefix = labels[0];
    if (blockList.some((blocked) => {
      const b = blocked.toLowerCase();
      return subPrefix === b || subPrefix.startsWith(`${b}-`) || subPrefix.endsWith(`-${b}`);
    })) {
      return false;
    }
  }

  if (user.allowed_exact.some((exact) => target === exact.toLowerCase())) {
    return true;
  }

  return user.allowed_suffixes.some((suffix) => {
    const norm = suffix.toLowerCase();
    const bounded = norm.startsWith(".") ? norm : `.${norm}`;
    return target.endsWith(bounded) && target.length > bounded.length;
  });
}

export function isValidPublicIp(ip: string, expectedType: "A" | "AAAA"): boolean {
  if (expectedType === "A") {
    const ipv4Regex =
      /^(?:(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)$/;
    if (!ipv4Regex.test(ip)) return false;
    const p = ip.split(".").map(Number);
    if (
      p[0] === 10 ||
      p[0] === 127 ||
      p[0] === 0 ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127)
    ) {
      return false;
    }
    return true;
  }

  if (expectedType === "AAAA") {
    try {
      if (!/^[0-9a-f:.]+$/i.test(ip)) return false;
      new URL(`http://[${ip}]`);
    } catch {
      return false;
    }
    const l = canonicalDnsIp(ip, "AAAA");
    if (
      l === "::1" ||
      l === "::" ||
      /^fe[89ab]/.test(l) ||
      l.startsWith("fc") ||
      l.startsWith("fd")
    ) {
      return false;
    }
    return true;
  }

  return false;
}

function canonicalDnsIp(ip: string, type: "A" | "AAAA"): string {
  return type === "AAAA" ? new URL(`http://[${ip}]`).hostname.slice(1, -1) : ip;
}

export type RecordIntent = { action: "preserve" | "clear" } | { action: "set"; ip: string };
export interface DnsIntents { A: RecordIntent; AAAA: RecordIntent }

type DnsLookup = Omit<CloudflareListResponse, "result"> & {
  result: Array<Omit<CloudflareDnsRecord, "type"> & { type: string }>;
};

type RecordValues = { type: "A" | "AAAA"; name: string; content: string; ttl: number; proxied: boolean };

export async function reconcileDnsIntents(
  zoneId: string,
  apiToken: string,
  hostname: string,
  intents: DnsIntents,
  config?: ServiceConfig | null,
): Promise<{ status: "good" | "nochg"; summary: string }> {
  const base = `https://api.cloudflare.com/client/v4/zones/${zoneId}/dns_records`;
  const headers = { Authorization: `Bearer ${apiToken}`, "Content-Type": "application/json" };
  async function call<T extends { success: boolean }>(url: string, init?: RequestInit): Promise<T> {
    const res = await fetch(url, { ...init, headers });
    if (!res.ok) throw new Error(`Cloudflare DNS HTTP ${res.status}`);
    const data = await res.json() as T;
    if (data?.success !== true) throw new Error("Cloudflare DNS rejected the operation");
    return data;
  }

  const max = config?.max_zone_records ?? 0;
  const proxied = config?.default_proxied ?? false;
  const ttl = proxied ? 1 : config?.default_ttl ?? 60;
  if (!(ttl === 1 || (Number.isInteger(ttl) && ttl >= 30 && ttl <= 86400))) {
    throw new Error("Invalid DNS TTL");
  }
  const types = ["A", "AAAA"] as const;
  // An explicit clear disabled by policy leaves the record untouched.
  const effective = { ...intents };
  if (effective.AAAA.action === "clear" && config?.allow_ipv6_auto_clear === false) {
    effective.AAAA = { action: "preserve" };
  }

  const adds: RecordValues[] = [];
  const edits: (RecordValues & { id: string })[] = [];
  const deletes: { id: string }[] = [];
  const ips: string[] = [];
  if (types.some((type) => effective[type].action !== "preserve")) {
    const records: DnsLookup["result"] = [];
    const perPage = 100;
    for (let page = 1; ; page++) {
      const { result, result_info } = await call<DnsLookup>(
        `${base}?name.exact=${encodeURIComponent(hostname)}&per_page=${perPage}&page=${page}`,
      );
      if (!Array.isArray(result)) throw new Error("Invalid DNS lookup response");
      records.push(...result.filter((r) => r.name.toLowerCase() === hostname.toLowerCase()));
      if (result_info?.total_pages !== undefined ? page >= result_info.total_pages : result.length < perPage) break;
      if (!result.length) throw new Error("Incomplete DNS lookup response");
    }

    for (const type of types) {
      const intent = effective[type];
      if (intent.action === "preserve") continue;
      const matches = records.filter((r) => r.type === type);
      if (matches.length > 1) throw new Error(`Ambiguous ${type} record set`);
      const existing = matches[0];
      if (intent.action !== "set") {
        if (existing) deletes.push({ id: existing.id });
        continue;
      }
      if (!isValidPublicIp(intent.ip, type)) throw new Error(`Invalid ${type} address`);
      const ip = canonicalDnsIp(intent.ip, type);
      ips.push(ip);
      const payload = { type, name: hostname, content: ip, ttl, proxied };
      if (!existing) {
        if (config?.allow_creation === false) throw new Error("DNS record creation is disabled");
        if (records.some((record) => record.type === "CNAME" || record.type === "NS")) {
          throw new Error("DNS name already has a conflicting record type");
        }
        adds.push(payload);
      } else if (canonicalDnsIp(existing.content, type) !== ip || existing.proxied !== proxied || existing.ttl !== ttl) {
        edits.push({ id: existing.id, ...payload });
      }
    }
  }

  if (adds.length && max > 0) {
    const count = (await call<CloudflareListResponse>(`${base}?per_page=1`)).result_info?.total_count;
    if (count === undefined || !Number.isInteger(count) || count < 0 || count - deletes.length + adds.length > max) {
      throw new Error("Zone record ceiling reached or count unavailable");
    }
  }

  const changed = Boolean(adds.length + edits.length + deletes.length);
  if (changed) {
    // One Cloudflare DB transaction; DNS cache/edge propagation is not atomic.
    const batch = await call<{ success: boolean; result?: Record<string, unknown[]> }>(`${base}/batch`, {
      method: "POST",
      body: JSON.stringify({
        ...(adds.length && { posts: adds }),
        ...(edits.length && { patches: edits }),
        ...(deletes.length && { deletes }),
      }),
    });
    for (const [name, expected] of [["posts", adds], ["patches", edits], ["deletes", deletes]] as const) {
      if (expected.length && batch.result?.[name]?.length !== expected.length) {
        throw new Error("Cloudflare DNS batch result could not be confirmed");
      }
    }
  }
  const status = changed ? "good" : "nochg";
  return { status, summary: [status, ...ips].join(" ") };
}

/** Compatibility wrapper. Omitted addresses are preserved; use reconcileDnsIntents to clear. */
export function reconcileDualStackRecords(
  zoneId: string, apiToken: string, hostname: string,
  ipv4: string | null, ipv6: string | null, _isAutoDetected: boolean,
  config?: ServiceConfig | null,
) {
  return reconcileDnsIntents(zoneId, apiToken, hostname, {
    A: ipv4 ? { action: "set", ip: ipv4 } : { action: "preserve" },
    AAAA: ipv6 ? { action: "set", ip: ipv6 } : { action: "preserve" },
  }, config);
}