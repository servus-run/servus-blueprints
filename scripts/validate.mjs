import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BLUEPRINTS_DIR = join(ROOT_DIR, 'blueprints');
const SCHEMA_FILE = join(ROOT_DIR, 'schema', 'servus-blueprint-v1.schema.json');

const CATEGORIES = new Set([
  'cms',
  'automation',
  'monitoring',
  'storage',
  'analytics',
  'backend',
  'security',
  'developer',
  'project-management',
  'collaboration',
  'database',
  'communication',
  'search',
  'web',
]);

const ID_RE = /^[a-z0-9][a-z0-9-]{1,40}$/;
const SLOT_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]{0,39}$/;
const COMPOSE_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,62}$/;
const PROFILE_ID_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;
const ENV_NAME_RE = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
const SUBDOMAIN_RE = /^[a-z0-9][a-z0-9-]{0,30}$/;
const DURATION_RE = /^\d+(ms|s|m|h)$/;
const PLACEHOLDER_RE = /\{\{([a-zA-Z0-9_.]+(?:\|[^{}]*)?)\}\}/g;
const IMAGE_RE = /^(?:[a-z0-9.-]+(?::\d+)?\/)?[a-z0-9._-]+(?:\/[a-z0-9._-]+)*(?::[A-Za-z0-9_][A-Za-z0-9._-]{0,127}|@sha256:[a-f0-9]{64})$/;

const MAX_CONFIG_FILE_BYTES = 65536;
const MAX_TOTAL_CONFIG_BYTES = 196608;

function fail(message) {
  throw new Error(message);
}

function assertSafeTarget(target, context) {
  if (typeof target !== 'string' || target.length < 2 || target.length > 240) {
    fail(`${context}: target path must be 2..240 chars.`);
  }
  if (!target.startsWith('/') || target.includes('..') || target.includes(':') || target.includes('\\') || /\s/.test(target)) {
    fail(`${context}: unsafe target path "${target}".`);
  }
  if (/[\x00-\x1f\x7f]/.test(target)) {
    fail(`${context}: control characters are forbidden in target path.`);
  }
}

function assertPinnedImage(image, context) {
  if (typeof image !== 'string' || image.length < 3 || image.length > 240) {
    fail(`${context}: invalid image string.`);
  }
  if (/:latest$/i.test(image)) {
    fail(`${context}: image "${image}" must not use :latest.`);
  }
  if (!IMAGE_RE.test(image)) {
    fail(`${context}: image "${image}" must include a pinned tag or @sha256 digest.`);
  }
}

function assertNoNestedPlaceholders(value, context) {
  const stripped = value.replace(PLACEHOLDER_RE, '');
  if (stripped.includes('{{') || stripped.includes('}}')) {
    fail(`${context}: nested or malformed template braces found.`);
  }
}

function validateCondition(when, inputKeys, domainKeys, context) {
  if (!when) return;
  if (typeof when !== 'object' || Array.isArray(when)) {
    fail(`${context}: "when" must be an object.`);
  }
  if ('inputTruthy' in when) {
    if (!inputKeys.has(when.inputTruthy)) fail(`${context}: unknown condition input "${when.inputTruthy}".`);
    return;
  }
  if ('inputFalsy' in when) {
    if (!inputKeys.has(when.inputFalsy)) fail(`${context}: unknown condition input "${when.inputFalsy}".`);
    return;
  }
  if ('domainAssigned' in when) {
    if (!domainKeys.has(when.domainAssigned)) fail(`${context}: unknown condition domain "${when.domainAssigned}".`);
    return;
  }
  if ('input' in when && ('equals' in when || 'notEquals' in when)) {
    if (!inputKeys.has(when.input)) fail(`${context}: unknown condition input "${when.input}".`);
    return;
  }
  fail(`${context}: unrecognized condition shape.`);
}

function validatePlaceholders(value, inputKeys, secretKeys, domainKeys, context) {
  assertNoNestedPlaceholders(value, context);
  for (const match of value.matchAll(PLACEHOLDER_RE)) {
    const rawExpr = match[1];
    const sep = rawExpr.indexOf('|');
    const path = sep === -1 ? rawExpr : rawExpr.slice(0, sep);
    if (path === 'workload.name' || path === 'project.name') continue;
    const parts = path.split('.');
    if (parts[0] === 'inputs' && parts.length === 2) {
      if (!inputKeys.has(parts[1])) fail(`${context}: unknown placeholder input "${parts[1]}".`);
      continue;
    }
    if (parts[0] === 'secrets' && parts.length === 2) {
      if (!secretKeys.has(parts[1])) fail(`${context}: unknown placeholder secret "${parts[1]}".`);
      continue;
    }
    if (parts[0] === 'domains' && parts.length === 3 && ['host', 'scheme', 'port', 'url'].includes(parts[2])) {
      if (!domainKeys.has(parts[1])) fail(`${context}: unknown placeholder domain "${parts[1]}".`);
      continue;
    }
    fail(`${context}: unsupported placeholder "{{${rawExpr}}}".`);
  }
}

function evaluateCondition(when, inputs, assignedDomains) {
  if (!when) return true;
  if ('inputTruthy' in when) return Boolean(inputs[when.inputTruthy]);
  if ('inputFalsy' in when) return !inputs[when.inputFalsy];
  if ('domainAssigned' in when) return assignedDomains.has(when.domainAssigned);
  if ('equals' in when) return inputs[when.input] === when.equals;
  return inputs[when.input] !== when.notEquals;
}

function validateBlueprint(dirName, raw) {
  const prefix = `blueprints/${dirName}/blueprint.json`;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    fail(`${prefix}: root must be an object.`);
  }
  if (raw.$schema !== undefined && (typeof raw.$schema !== 'string' || raw.$schema.length > 300)) {
    fail(`${prefix}: invalid $schema field.`);
  }
  if (raw.schemaVersion !== 'servus-blueprint/v1') {
    fail(`${prefix}: schemaVersion must equal "servus-blueprint/v1".`);
  }
  if (typeof raw.id !== 'string' || !ID_RE.test(raw.id) || raw.id !== dirName) {
    fail(`${prefix}: id "${raw.id}" must match folder name "${dirName}" and pattern ${ID_RE}.`);
  }
  if (typeof raw.name !== 'string' || raw.name.length < 1 || raw.name.length > 80) fail(`${prefix}: invalid name.`);
  if (typeof raw.tagline !== 'string' || raw.tagline.length < 1 || raw.tagline.length > 160) fail(`${prefix}: invalid tagline.`);
  if (typeof raw.description !== 'string' || raw.description.length < 1 || raw.description.length > 2000) fail(`${prefix}: invalid description.`);
  if (!CATEGORIES.has(raw.category)) fail(`${prefix}: unsupported category "${raw.category}".`);
  if (typeof raw.version !== 'string' || raw.version.length < 1 || raw.version.length > 40) fail(`${prefix}: invalid version.`);
  if (typeof raw.setup !== 'string' || raw.setup.length < 1 || raw.setup.length > 2000) fail(`${prefix}: invalid setup.`);

  const inputs = raw.inputs ?? [];
  const secrets = raw.secrets ?? [];
  const domains = raw.domains ?? [];
  const profiles = raw.profiles ?? [];
  const files = raw.files ?? [];
  const volumes = raw.volumes ?? [];
  const networks = raw.networks ?? [];
  const services = raw.services ?? [];

  if (!Array.isArray(services) || services.length === 0) fail(`${prefix}: at least one service is required.`);
  if (!Array.isArray(profiles) || profiles.length === 0) fail(`${prefix}: at least one profile is required.`);

  const collectUnique = (items, keyProp, regex, label) => {
    const keys = new Set();
    for (const item of items) {
      const k = item?.[keyProp];
      if (typeof k !== 'string' || !regex.test(k)) fail(`${prefix}: invalid ${label} key "${k}".`);
      if (keys.has(k)) fail(`${prefix}: duplicate ${label} key "${k}".`);
      keys.add(k);
    }
    return keys;
  };

  const inputKeys = collectUnique(inputs, 'key', SLOT_KEY_RE, 'input');
  const secretKeys = collectUnique(secrets, 'key', SLOT_KEY_RE, 'secret');
  const domainKeys = collectUnique(domains, 'key', SLOT_KEY_RE, 'domain');
  const profileIds = collectUnique(profiles, 'id', PROFILE_ID_RE, 'profile');
  const serviceNames = collectUnique(services, 'name', COMPOSE_NAME_RE, 'service');
  const fileKeys = collectUnique(files, 'key', COMPOSE_NAME_RE, 'file');
  const volumeNames = collectUnique(volumes, 'name', COMPOSE_NAME_RE, 'volume');
  const networkNames = collectUnique(networks, 'name', COMPOSE_NAME_RE, 'network');

  for (const field of inputs) {
    if (field.type === 'select' && (!Array.isArray(field.options) || field.options.length === 0)) {
      fail(`${prefix}: select input "${field.key}" must define options.`);
    }
  }
  for (const sec of secrets) {
    if (!['base64url', 'hex', 'alphanumeric', 'uuid'].includes(sec.format)) {
      fail(`${prefix}: invalid secret format "${sec.format}".`);
    }
    if (!Number.isInteger(sec.bytes) || sec.bytes < 16 || sec.bytes > 64) {
      fail(`${prefix}: secret "${sec.key}" bytes must be an integer 16..64.`);
    }
  }

  let primaryCount = 0;
  for (const slot of domains) {
    if (!serviceNames.has(slot.service)) fail(`${prefix}: domain "${slot.key}" references unknown service "${slot.service}".`);
    if (!Number.isInteger(slot.port) || slot.port < 1 || slot.port > 65535) fail(`${prefix}: invalid port on domain "${slot.key}".`);
    if (slot.subdomainPrefix !== undefined && !SUBDOMAIN_RE.test(slot.subdomainPrefix)) {
      fail(`${prefix}: invalid subdomainPrefix "${slot.subdomainPrefix}".`);
    }
    if (slot.primary) primaryCount += 1;
  }
  if (primaryCount > 1) fail(`${prefix}: at most one domain slot can be marked primary.`);

  if (!profileIds.has(raw.defaultProfile)) {
    fail(`${prefix}: defaultProfile "${raw.defaultProfile}" does not exist in profiles.`);
  }
  for (const prof of profiles) {
    for (const [svcName, res] of Object.entries(prof.services ?? {})) {
      if (!serviceNames.has(svcName)) fail(`${prefix}: profile "${prof.id}" references unknown service "${svcName}".`);
      if (!(res.cpus > 0 && res.cpus <= 64)) fail(`${prefix}: invalid cpus in profile "${prof.id}.${svcName}".`);
      if (!Number.isInteger(res.memoryMb) || res.memoryMb < 64 || res.memoryMb > 131072) {
        fail(`${prefix}: invalid memoryMb in profile "${prof.id}.${svcName}".`);
      }
    }
  }

  for (const v of volumes) validateCondition(v.when, inputKeys, domainKeys, `${prefix} volume.${v.name}`);
  for (const n of networks) validateCondition(n.when, inputKeys, domainKeys, `${prefix} network.${n.name}`);

  const fileTargetsByService = new Map();
  let totalConfigBytes = 0;
  for (const file of files) {
    if (!serviceNames.has(file.service)) fail(`${prefix}: file "${file.key}" references unknown service "${file.service}".`);
    assertSafeTarget(file.target, `${prefix} file.${file.key}`);
    validateCondition(file.when, inputKeys, domainKeys, `${prefix} file.${file.key}`);
    validatePlaceholders(file.content, inputKeys, secretKeys, domainKeys, `${prefix} file.${file.key}.content`);
    const bytes = Buffer.byteLength(file.content, 'utf8');
    if (bytes > MAX_CONFIG_FILE_BYTES) fail(`${prefix}: file "${file.key}" exceeds 64 KiB.`);
    totalConfigBytes += bytes;
    const set = fileTargetsByService.get(file.service) ?? new Set();
    if (set.has(file.target)) fail(`${prefix}: duplicate config target "${file.target}" on "${file.service}".`);
    set.add(file.target);
    fileTargetsByService.set(file.service, set);
  }
  if (totalConfigBytes > MAX_TOTAL_CONFIG_BYTES) fail(`${prefix}: total inline file content exceeds 192 KiB.`);

  validatePlaceholders(raw.setup, inputKeys, secretKeys, domainKeys, `${prefix} setup`);

  for (const svc of services) {
    assertPinnedImage(svc.image, `${prefix} service.${svc.name}`);
    validateCondition(svc.when, inputKeys, domainKeys, `${prefix} service.${svc.name}`);
    if (!(svc.resources?.cpus > 0 && svc.resources.cpus <= 64) || !Number.isInteger(svc.resources?.memoryMb)) {
      fail(`${prefix}: service "${svc.name}" missing valid base resources.`);
    }
    if (svc.workingDir !== undefined) assertSafeTarget(svc.workingDir, `${prefix} service.${svc.name}.workingDir`);
    for (const cmdPart of Array.isArray(svc.command) ? svc.command : svc.command ? [svc.command] : []) {
      validatePlaceholders(cmdPart, inputKeys, secretKeys, domainKeys, `${prefix} service.${svc.name}.command`);
    }
    for (const epPart of Array.isArray(svc.entrypoint) ? svc.entrypoint : svc.entrypoint ? [svc.entrypoint] : []) {
      validatePlaceholders(epPart, inputKeys, secretKeys, domainKeys, `${prefix} service.${svc.name}.entrypoint`);
    }
    for (const [envKey, envVal] of Object.entries(svc.environment ?? {})) {
      if (!ENV_NAME_RE.test(envKey)) fail(`${prefix}: invalid env var name "${envKey}" on "${svc.name}".`);
      const cases = typeof envVal === 'string' ? [{ value: envVal }] : Array.isArray(envVal) ? envVal : [envVal];
      for (const c of cases) {
        validateCondition(c.when, inputKeys, domainKeys, `${prefix} service.${svc.name}.env.${envKey}`);
        validatePlaceholders(c.value, inputKeys, secretKeys, domainKeys, `${prefix} service.${svc.name}.env.${envKey}`);
      }
    }
    const volTargets = new Set();
    for (const mount of svc.volumes ?? []) {
      if (!volumeNames.has(mount.volume)) fail(`${prefix}: service "${svc.name}" references unknown volume "${mount.volume}".`);
      assertSafeTarget(mount.target, `${prefix} service.${svc.name}.volumes`);
      if (volTargets.has(mount.target)) fail(`${prefix}: duplicate volume target "${mount.target}" on "${svc.name}".`);
      if (fileTargetsByService.get(svc.name)?.has(mount.target)) {
        fail(`${prefix}: config file collides with volume target "${mount.target}" on "${svc.name}".`);
      }
      volTargets.add(mount.target);
    }
    for (const net of svc.networks ?? []) {
      if (!networkNames.has(net)) fail(`${prefix}: service "${svc.name}" references unknown network "${net}".`);
    }
    for (const dep of svc.dependsOn ?? []) {
      if (dep === svc.name || !serviceNames.has(dep)) {
        fail(`${prefix}: service "${svc.name}" has invalid dependsOn "${dep}".`);
      }
    }
    if (svc.healthcheck) {
      for (const field of ['interval', 'timeout', 'startPeriod']) {
        if (svc.healthcheck[field] !== undefined && !DURATION_RE.test(svc.healthcheck[field])) {
          fail(`${prefix}: invalid healthcheck.${field} on "${svc.name}".`);
        }
      }
    }
  }
  void fileKeys;
}

function compileSyntheticCompose(blueprint) {
  const inputs = {};
  for (const field of blueprint.inputs ?? []) {
    if (field.default !== undefined) inputs[field.key] = field.default;
    else if (field.type === 'email') inputs[field.key] = 'admin@example.com';
    else if (field.type === 'boolean') inputs[field.key] = true;
    else if (field.type === 'number') inputs[field.key] = field.min ?? 1;
    else if (field.type === 'select') inputs[field.key] = field.options[0].value;
    else inputs[field.key] = 'x'.repeat(Math.max(1, field.min ?? 8));
  }
  const secrets = Object.fromEntries((blueprint.secrets ?? []).map((s, idx) => [s.key, `${s.prefix ?? ''}verify_secret_${idx}_0123456789abcdef`]));
  const domains = new Map();
  for (const slot of blueprint.domains ?? []) {
    domains.set(slot.key, {
      host: `${slot.key}.verify.example.test`,
      scheme: slot.httpsDefault === false ? 'http' : 'https',
      port: String(slot.port),
      url: `${slot.httpsDefault === false ? 'http' : 'https'}://${slot.key}.verify.example.test`,
    });
  }
  const assignedDomainKeys = new Set(domains.keys());

  const render = text =>
    text.replace(PLACEHOLDER_RE, (_, rawExpr) => {
      const sep = rawExpr.indexOf('|');
      const path = sep === -1 ? rawExpr : rawExpr.slice(0, sep);
      const fallback = sep === -1 ? '' : rawExpr.slice(sep + 1);
      let val;
      if (path === 'workload.name') val = 'verify-workload';
      else if (path === 'project.name') val = 'verify-project';
      else {
        const parts = path.split('.');
        if (parts[0] === 'inputs') val = inputs[parts[1]] !== undefined ? String(inputs[parts[1]]) : undefined;
        else if (parts[0] === 'secrets') val = secrets[parts[1]];
        else if (parts[0] === 'domains') val = domains.get(parts[1])?.[parts[2]];
      }
      return val !== undefined && val !== '' ? val : fallback;
    });

  const escapeComposeDollar = text => text.replace(/\$/g, '$$$$');

  const activeServices = (blueprint.services ?? []).filter(s => evaluateCondition(s.when, inputs, assignedDomainKeys));
  const activeServiceNames = new Set(activeServices.map(s => s.name));
  const activeVolumes = new Set((blueprint.volumes ?? []).filter(v => evaluateCondition(v.when, inputs, assignedDomainKeys)).map(v => v.name));
  const activeNetworks = (blueprint.networks ?? []).filter(n => evaluateCondition(n.when, inputs, assignedDomainKeys));
  const activeNetworkNames = new Set(activeNetworks.map(n => n.name));
  const activeFiles = (blueprint.files ?? []).filter(f => activeServiceNames.has(f.service) && evaluateCondition(f.when, inputs, assignedDomainKeys));

  const servicesOut = {};
  const usedVolumes = new Set();
  const usedNetworks = new Set();

  for (const svc of activeServices) {
    const entry = {
      image: svc.image,
      restart: svc.restart ?? 'unless-stopped',
      cpus: svc.resources.cpus,
      mem_limit: svc.resources.memoryMb >= 1024 && svc.resources.memoryMb % 1024 === 0 ? `${svc.resources.memoryMb / 1024}g` : `${svc.resources.memoryMb}m`,
    };
    if (svc.command !== undefined) {
      entry.command = Array.isArray(svc.command) ? svc.command.map(render) : render(svc.command);
    }
    if (svc.entrypoint !== undefined) {
      entry.entrypoint = Array.isArray(svc.entrypoint) ? svc.entrypoint.map(render) : render(svc.entrypoint);
    }
    if (svc.user) entry.user = svc.user;
    if (svc.workingDir) entry.working_dir = svc.workingDir;
    if (svc.init) entry.init = true;
    if (svc.readOnly) entry.read_only = true;
    if (svc.expose?.length) entry.expose = svc.expose.map(String);

    const envOut = {};
    for (const [k, rawVal] of Object.entries(svc.environment ?? {})) {
      if (typeof rawVal === 'string') envOut[k] = escapeComposeDollar(render(rawVal));
      else {
        const list = Array.isArray(rawVal) ? rawVal : [rawVal];
        const matched = list.find(c => evaluateCondition(c.when, inputs, assignedDomainKeys));
        if (matched) envOut[k] = escapeComposeDollar(render(matched.value));
      }
    }
    if (Object.keys(envOut).length > 0) entry.environment = envOut;

    const svcVolumes = (svc.volumes ?? []).filter(m => activeVolumes.has(m.volume));
    if (svcVolumes.length > 0) {
      entry.volumes = svcVolumes.map(m => {
        usedVolumes.add(m.volume);
        return `${m.volume}:${m.target}${m.readOnly ? ':ro' : ''}`;
      });
    }
    const svcFiles = activeFiles.filter(f => f.service === svc.name);
    if (svcFiles.length > 0) {
      entry.configs = svcFiles.map(f => ({
        source: f.key,
        target: f.target,
        mode: f.mode ?? 292,
      }));
    }
    const svcNets = (svc.networks ?? []).filter(n => activeNetworkNames.has(n));
    if (svcNets.length > 0) {
      svcNets.forEach(n => usedNetworks.add(n));
      entry.networks = svcNets;
    }
    const deps = (svc.dependsOn ?? []).filter(d => activeServiceNames.has(d));
    if (deps.length > 0) entry.depends_on = deps;
    if (svc.healthcheck) {
      entry.healthcheck = {
        test: svc.healthcheck.test,
        ...(svc.healthcheck.interval ? { interval: svc.healthcheck.interval } : {}),
        ...(svc.healthcheck.timeout ? { timeout: svc.healthcheck.timeout } : {}),
        ...(svc.healthcheck.startPeriod ? { start_period: svc.healthcheck.startPeriod } : {}),
        ...(svc.healthcheck.retries ? { retries: svc.healthcheck.retries } : {}),
      };
    }
    servicesOut[svc.name] = entry;
  }

  const compose = { services: servicesOut };
  if (usedVolumes.size > 0) compose.volumes = Object.fromEntries([...usedVolumes].map(v => [v, {}]));
  if (usedNetworks.size > 0) {
    compose.networks = Object.fromEntries(activeNetworks.filter(n => usedNetworks.has(n.name)).map(n => [n.name, n.internal ? { internal: true } : {}]));
  }
  if (activeFiles.length > 0) {
    compose.configs = Object.fromEntries(activeFiles.map(f => [f.key, { name: `verify_${f.key}`, content: escapeComposeDollar(render(f.content)) }]));
  }
  return compose;
}

function main() {
  const withDocker = process.argv.includes('--docker');
  JSON.parse(readFileSync(SCHEMA_FILE, 'utf8'));

  const entries = readdirSync(BLUEPRINTS_DIR)
    .filter(name => statSync(join(BLUEPRINTS_DIR, name)).isDirectory())
    .sort();
  if (entries.length === 0) fail('No blueprints found.');

  for (const dir of entries) {
    const bpPath = join(BLUEPRINTS_DIR, dir, 'blueprint.json');
    const blueprint = JSON.parse(readFileSync(bpPath, 'utf8'));
    validateBlueprint(dir, blueprint);

    if (withDocker) {
      const compose = compileSyntheticCompose(blueprint);
      const res = spawnSync('docker', ['compose', '--file', '-', 'config'], {
        input: JSON.stringify(compose),
        encoding: 'utf8',
      });
      if (res.error) fail(`Failed to execute docker compose: ${res.error.message}`);
      if (res.status !== 0) {
        fail(`docker compose validation failed for "${dir}":\n${res.stderr || res.stdout}`);
      }
    }
    console.log(`OK ${dir} (${blueprint.version})${withDocker ? ' [docker compose ok]' : ''}`);
  }
  console.log(`Validated ${entries.length} blueprints.`);
}

main();
