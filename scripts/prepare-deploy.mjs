import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const id = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const validId = (value, pattern) => typeof value === 'string' && pattern.test(value) && /[1-9a-f]/.test(value);

function validateTarget(raw, label) {
  if (!raw) throw new Error(`Missing ${label} target`);
  const t = JSON.parse(raw);
  if (!t || !validId(t.account_id, id) || !validId(t.kv_id, id) || !validId(t.d1_id, uuid) ||
      typeof t.worker !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(t.worker) ||
      typeof t.d1_name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(t.d1_name) ||
      !t.zones || typeof t.zones !== 'object' || Array.isArray(t.zones) || !Object.keys(t.zones).length ||
      !Object.entries(t.zones).every(([name, zone]) => name.length <= 239 && domain.test(name) && validId(zone, id))) {
    throw new Error(`Invalid ${label} target configuration`);
  }
  return t;
}

const label = process.argv[2];
if (label !== 'staging' && label !== 'production') throw new Error('Specify staging or production');
const stage = validateTarget(process.env.DDNS_STAGING_TARGET, 'staging');
const prod = validateTarget(process.env.DDNS_PRODUCTION_TARGET, 'production');
if (stage.worker === prod.worker || stage.kv_id === prod.kv_id || stage.d1_id === prod.d1_id ||
    (stage.account_id === prod.account_id && stage.d1_name === prod.d1_name) ||
    Object.values(stage.zones).some((zone) => Object.values(prod.zones).includes(zone)) ||
    Object.keys(stage.zones).some((s) => Object.keys(prod.zones).some((p) => s === p || s.endsWith(`.${p}`) || p.endsWith(`.${s}`)))) {
  throw new Error('Staging and production must use distinct Workers, KV, D1 and non-overlapping DNS zones');
}
const t = label === 'staging' ? stage : prod;
if (process.env.CLOUDFLARE_ACCOUNT_ID && t.account_id !== process.env.CLOUDFLARE_ACCOUNT_ID) {
  throw new Error('Cloudflare account mismatch for selected deployment');
}
const base = JSON.parse(readFileSync(root('wrangler.jsonc'), 'utf8'));
const settings = JSON.parse(readFileSync(root('default-config.json'), 'utf8'));
const config = {
  ...base, name: t.worker, account_id: t.account_id, preview_urls: false,
  vars: { ...base.vars, DDNS_ENVIRONMENT: label },
  routes: Object.keys(t.zones).flatMap((name) => ['ddns.', base.vars.ONBOARD_PREFIX].map((prefix) => ({
    pattern: `${prefix}${name}`, custom_domain: true,
  }))),
  kv_namespaces: [{ binding: 'KV', id: t.kv_id }],
  d1_databases: [{ binding: 'ONBOARD_DB', database_name: t.d1_name, database_id: t.d1_id, migrations_dir: 'migrations' }],
};
writeFileSync(root('wrangler.deploy.jsonc'), `${JSON.stringify(config, null, 2)}\n`);
writeFileSync(root('config.deploy.json'), `${JSON.stringify({ ...settings, zone_map: t.zones }, null, 2)}\n`);
