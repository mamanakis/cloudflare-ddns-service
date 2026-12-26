import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const root = (name) => fileURLToPath(new URL(`../${name}`, import.meta.url));
const id = /^[a-f0-9]{32}$/;
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const domain = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const validId = (value, pattern) => typeof value === 'string' && pattern.test(value) && /[1-9a-f]/.test(value);

function validateTarget(raw, name) {
  let t;
  try {
    t = JSON.parse(raw);
  } catch {
    throw new Error(`${name} must contain valid JSON. See README.md for the target template.`);
  }
  if (!t || !validId(t.account_id, id) || !validId(t.kv_id, id) || !validId(t.d1_id, uuid) ||
      typeof t.worker !== 'string' || !/^[a-z0-9][a-z0-9-]{0,62}$/.test(t.worker) ||
      typeof t.d1_name !== 'string' || !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(t.d1_name) ||
      !t.zones || typeof t.zones !== 'object' || Array.isArray(t.zones) || !Object.keys(t.zones).length ||
      !Object.entries(t.zones).every(([name, zone]) => name.length <= 239 && domain.test(name) && validId(zone, id))) {
    throw new Error(`Invalid ${name} configuration. See README.md for the target template.`);
  }
  return t;
}

const [label, option, ...extra] = process.argv.slice(2);
if ((label !== 'staging' && label !== 'production') ||
    (option !== undefined && option !== '--check') || extra.length) {
  console.error('Usage: node scripts/prepare-deploy.mjs <staging|production> [--check]');
  process.exit(2);
}
const stageVar = 'DDNS_STAGING_TARGET';
const prodVar = 'DDNS_PRODUCTION_TARGET';
const missing = [stageVar, prodVar].filter((name) => !process.env[name]?.trim());
if (missing.length) {
  const setup = process.env.GITHUB_ACTIONS === 'true'
    ? 'Set both as GitHub repository variables under Settings > Secrets and variables > Actions > Variables.'
    : 'Set both environment variables before running this command.';
  console.error(`Missing deployment target JSON: ${missing.join(', ')}. ${setup} See README.md for the target template.`);
  process.exit(1);
}
const stage = validateTarget(process.env[stageVar], stageVar);
const prod = validateTarget(process.env[prodVar], prodVar);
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
if (option === '--check') {
  console.log(`Validated ${label} target and staging/production resource separation.`);
  process.exit(0);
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
