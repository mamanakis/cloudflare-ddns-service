import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { ddnsHandler } from "../src/index";
import { sha256Hex } from "../src/security";
import type { CloudflareDnsRecord, Env, ServiceConfig, UserRule } from "../src/types";
import schema from "../migrations/0001_onboarding.sql?raw";

declare module "cloudflare:test" { interface ProvidedEnv extends Env {} }

const ZONE_ID = "00000000000000000000000000000001";
const CHILD_ZONE_ID = "00000000000000000000000000000002";
const HOSTNAME = "kb.example.com";
const PIN = "84920174";
const a: CloudflareDnsRecord = { id: "a", name: HOSTNAME, type: "A", content: "192.0.2.1", ttl: 60, proxied: false };
const aaaa: CloudflareDnsRecord = { id: "aaaa", name: HOSTNAME, type: "AAAA", content: "2001:db8::1", ttl: 60, proxied: false };
const settings: ServiceConfig = { block_list: ["admin"], allow_creation: true, default_ttl: 60 };

async function request(url: string, init?: RequestInit) {
  const ctx = createExecutionContext();
  const res = await ddnsHandler(new Request(url, init), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
}
function onboard(username: string, pin = PIN, retryKey = "a".repeat(64)) {
  return request("https://onboard-ddns.example.com/onboard", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ username, pin, mode: "token", retryKey }),
  });
}
function portal() { return request("https://onboard-ddns.example.com/"); }
async function invite(username: string, expiry = Date.now() + 60000) {
  await env.ONBOARD_DB.prepare("INSERT INTO onboarding (username, invite_id, pin, expires_at) VALUES (?, ?, ?, ?)")
    .bind(username, `invite-${username}`, PIN, expiry).run();
}
async function legacyUser(id = "router", hosts = [HOSTNAME], suffixes: string[] = []) {
  const salt = "fixture-salt";
  const secret_hash = await sha256Hex(`${salt}fixture-token`);
  await env.KV.put(`user:${id}`, JSON.stringify({ id, salt, secret_hash, allowed_exact: hosts, allowed_suffixes: suffixes } satisfies UserRule));
}
function update(params = "", opts: { host?: string; ip?: string; user?: string; token?: string; auth?: string } = {}) {
  const { host = HOSTNAME, ip, user = "router", token = "fixture-token", auth = `Basic ${btoa(`${user}:${token}`)}` } = opts;
  return request(`https://ddns.example.com/nic/update?hostname=${host}${params ? `&${params}` : ""}`, {
    headers: { Authorization: auth, ...(ip && { "CF-Connecting-IP": ip }) },
  });
}
function mockDns(records: CloudflareDnsRecord[], options: { rejectBatch?: boolean; count?: number; secondPage?: CloudflareDnsRecord[] } = {}) {
  const fetcher = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input));
    if (url.searchParams.has("name.exact")) {
      const result = url.searchParams.get("page") === "2" ? options.secondPage : records;
      return Response.json({ success: true, result, result_info: { total_pages: options.secondPage ? 2 : 1 } });
    }
    if (url.searchParams.get("per_page") === "1") {
      return Response.json({ success: true, result: [], result_info: { total_count: options.count } });
    }
    if (url.pathname.endsWith("/batch") && init?.method === "POST") {
      if (options.rejectBatch) return Response.json({ success: false, errors: [{ message: "fixture rejection" }] });
      return Response.json({ success: true, result: JSON.parse(String(init.body)) });
    }
    throw new Error(`Unexpected fetch: ${url.pathname}`);
  });
  const batches = () => fetcher.mock.calls.flatMap(([url, opt]) =>
    String(url).endsWith("/batch") ? [JSON.parse(String(opt?.body))] : []);
  return { fetcher, batches };
}

beforeEach(async () => {
  await env.ONBOARD_DB.prepare(schema.replace("CREATE TABLE", "CREATE TABLE IF NOT EXISTS")).run();
  await env.ONBOARD_DB.prepare("DELETE FROM onboarding").run();
  await env.KV.put("zone:map", JSON.stringify({ "example.com": ZONE_ID, "child.example.com": CHILD_ZONE_ID }));
  await env.KV.put("config:settings", JSON.stringify(settings));
});
afterEach(() => { vi.restoreAllMocks(); });

describe("transactional onboarding", () => {
  it("keeps the portal dark without an unexpired invite", async () => {
    expect((await portal()).status).toBe(404);
    await invite("old-router", Date.now() - 1000);
    expect((await portal()).status).toBe(404);
    expect((await onboard("old-router")).status).toBe(403);
  });

  it("commits one credential, allows recovery with the same retry key, and initially denies DNS access", async () => {
    await invite("new-router");
    expect((await portal()).status).toBe(200);
    const first = await onboard("new-router");
    expect(first.status).toBe(200);
    const data = await first.json<{ secret: string }>();
    expect(data.secret).toMatch(/^[A-Za-z0-9]{16}$/);
    const retry = await onboard("new-router");
    expect(retry.status).toBe(200);
    expect(await retry.json()).toEqual({ username: "new-router", secret: data.secret, mode: "token" });
    expect((await onboard("new-router", PIN, "b".repeat(64))).status).toBe(403);
    expect((await portal()).status).toBe(404);
    expect(await env.KV.get("user:new-router")).toBeNull();
    const res = await update("ip=192.0.2.3", { user: "new-router", token: data.secret });
    expect(await res.text()).toBe("nohost");
    await env.KV.put("user:new-router", JSON.stringify({ id: "new-router", allowed_exact: [HOSTNAME], allowed_suffixes: [] }));
    const dns = mockDns([]);
    expect(await (await update("ip=192.0.2.3", { user: "new-router", token: data.secret })).text()).toBe("good 192.0.2.3");
    expect(dns.batches()).toHaveLength(1);
  });

  it("retains password mode without storing the plaintext password", async () => {
    await invite("pw-router");
    const password = "ExampleRouter99";
    const submit = () => request("https://onboard-ddns.example.com/onboard", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ username: "pw-router", pin: PIN, mode: "password", password, retryKey: "d".repeat(64) }),
    });
    expect((await submit()).status).toBe(200);
    expect(await (await submit()).json()).toEqual({ username: "pw-router", secret: password, mode: "password" });
    const row = await env.ONBOARD_DB.prepare("SELECT * FROM onboarding WHERE username = 'pw-router'").first();
    expect(JSON.stringify(row)).not.toContain(password);
  });

  it("allows one winner when different retry keys redeem concurrently", async () => {
    await invite("race-router");
    const stats = (await Promise.all([onboard("race-router"), onboard("race-router", PIN, "b".repeat(64))])).map((r) => r.status);
    expect(stats.sort()).toEqual([200, 403]);
    const stored = await env.ONBOARD_DB.prepare("SELECT pin, secret_hash FROM onboarding WHERE username = 'race-router'").first<{ pin: string | null; secret_hash: string | null }>();
    expect(stored?.pin).toBeNull();
    expect(stored?.secret_hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it("counts concurrent failed attempts and consumes the invite at the threshold", async () => {
    await invite("mistyped-router");
    const responses = await Promise.all([1, 2, 3, 4].map(() => onboard("mistyped-router", "00000000")));
    expect(responses.map((r) => r.status)).toEqual([403, 403, 403, 403]);
    const row = await env.ONBOARD_DB.prepare("SELECT attempts, pin FROM onboarding WHERE username = 'mistyped-router'").first();
    expect(row).toEqual({ attempts: 3, pin: null });
    expect((await onboard("mistyped-router")).status).toBe(403);
  });
});

describe("DNS reconciliation", () => {
  beforeEach(async () => { await legacyUser(); });

  it("preserves the other family on explicit one-family, DynDNS2 and passive updates", async () => {
    const dns = mockDns([a, aaaa]);
    expect(await (await update("ip=192.0.2.2")).text()).toBe("good 192.0.2.2");
    expect(await (await update("myip=2001:db8::2")).text()).toBe("good 2001:db8::2");
    expect(await (await update("", { ip: "192.0.2.2", auth: "Bearer router:fixture-token" })).text()).toBe("good 192.0.2.2");
    expect(dns.batches().map(({ patches, deletes }) => [patches[0].id, deletes])).toEqual([
      ["a", undefined], ["aaaa", undefined], ["a", undefined],
    ]);
  });

  it("sends a single batch for a mixed update and explicit clear", async () => {
    const dns = mockDns([a, aaaa]);
    expect(await (await update("ip=192.0.2.2&ipv6=")).text()).toBe("good 192.0.2.2");
    expect(dns.batches()).toEqual([{ patches: [{ ...a, content: "192.0.2.2" }], deletes: [{ id: "aaaa" }] }]);
    expect(dns.fetcher).toHaveBeenCalledTimes(2);
  });

  it("respects disabled AAAA clearing and rejects malformed intent before lookups", async () => {
    await env.KV.put("config:settings", JSON.stringify({ ...settings, allow_ipv6_auto_clear: false }));
    const dns = mockDns([a, aaaa]);
    expect(await (await update("ipv6=")).text()).toBe("nochg");
    for (const query of ["ip=192.168.1.5&ipv6=", "ipv6=%20", "ip=192.0.2.1&myip=192.0.2.2", "myip=192.0.2.1,192.0.2.2"]) {
      const res = await update(query);
      expect(res.status).toBe(400);
      expect(await res.text()).toBe("dnserr");
    }
    expect(dns.fetcher).not.toHaveBeenCalled();
  });

  it("normalizes IPv6 and only writes when content, TTL or proxy mode differs", async () => {
    const dns = mockDns([a, aaaa]);
    expect(await (await update("myip=192.0.2.1,2001:0DB8:0:0:0:0:0:1")).text()).toBe("nochg 192.0.2.1 2001:db8::1");
    expect(dns.batches()).toEqual([]);
    await env.KV.put("config:settings", JSON.stringify({ ...settings, default_ttl: 120 }));
    expect(await (await update("ip=192.0.2.1")).text()).toBe("good 192.0.2.1");
    expect(dns.batches()).toEqual([{ patches: [{ ...a, ttl: 120 }] }]);
  });

  it("validates creation and duplicate conflicts without mutating other records", async () => {
    const dns = mockDns([a]);
    await env.KV.put("config:settings", JSON.stringify({ ...settings, allow_creation: false }));
    expect(await (await update("ip=&ipv6=2001:db8::3")).text()).toBe("911");
    expect(dns.batches()).toEqual([]);
    dns.fetcher.mockRestore();
    const duplicate = mockDns([a, aaaa], { secondPage: [{ ...aaaa, id: "other" }] });
    expect(await (await update("ip=192.0.2.2&ipv6=")).text()).toBe("911");
    expect(duplicate.batches()).toEqual([]);
  });

  it("rejects an API failure envelope and submits both planned creations together", async () => {
    const dns = mockDns([], { rejectBatch: true });
    const res = await update("ip=192.0.2.2&ipv6=2001:db8::2");
    expect(res.status).toBe(502);
    expect(await res.text()).toBe("911");
    expect(dns.batches()[0].posts).toHaveLength(2);
  });

  it("checks a dual-create against the projected ceiling", async () => {
    await env.KV.put("config:settings", JSON.stringify({ ...settings, max_zone_records: 50 }));
    const dns = mockDns([], { count: 49 });
    expect(await (await update("ip=192.0.2.2&ipv6=2001:db8::2")).text()).toBe("911");
    expect(dns.batches()).toEqual([]);
  });

  it("routes to the most specific zone regardless of map order", async () => {
    const name = "node.child.example.com";
    await legacyUser("child-router", [name]);
    const dns = mockDns([]);
    expect(await (await update("ip=192.0.2.4", { host: name, user: "child-router" })).text()).toBe("good 192.0.2.4");
    expect(String(dns.fetcher.mock.calls[0][0])).toContain(`/zones/${CHILD_ZONE_ID}/`);
  });

  it("enforces the block list even for wildcard authorizations", async () => {
    await legacyUser("suffix-router", [], [".example.com"]);
    const res = await update("ip=192.0.2.4", { host: "admin.example.com", user: "suffix-router" });
    expect(res.status).toBe(403);
    expect(await res.text()).toBe("nohost");
  });

  it("blocks a client IP after three failed DDNS credential checks", async () => {
    for (let i = 0; i < 3; i++) {
      expect((await update("", { ip: "198.51.100.200", user: "unknown-router", token: "incorrect" })).status).toBe(403);
    }
    expect(await env.KV.get("blocked_ip:198.51.100.200")).not.toBeNull();
  });
});