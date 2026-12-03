import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BLUEPRINTS_DIR = join(ROOT_DIR, 'blueprints');
const SCHEMA_SRC = join(ROOT_DIR, 'schema', 'servus-blueprint-v1.schema.json');
const DIST_DIR = join(ROOT_DIR, 'dist');
const PUBLIC_SCHEMA_URL = 'https://blueprints.servus.run/schema/servus-blueprint-v1.schema.json';

function canonicalJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return '[' + value.map(item => canonicalJson(item)).join(',') + ']';
  }
  const keys = Object.keys(value)
    .filter(key => value[key] !== undefined)
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return '{' + keys.map(key => `${JSON.stringify(key)}:${canonicalJson(value[key])}`).join(',') + '}';
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function main() {
  const dirs = readdirSync(BLUEPRINTS_DIR)
    .filter(name => statSync(join(BLUEPRINTS_DIR, name)).isDirectory())
    .sort();

  const rawBlueprints = dirs.map(dir => JSON.parse(readFileSync(join(BLUEPRINTS_DIR, dir, 'blueprint.json'), 'utf8')));
  rawBlueprints.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));

  const catalogTemplates = rawBlueprints.map(({ $schema: _ignored, ...blueprint }) => blueprint);
  const sha256 = createHash('sha256').update(canonicalJson(catalogTemplates)).digest('hex');

  const now = process.env.SOURCE_DATE_EPOCH
    ? new Date(Number(process.env.SOURCE_DATE_EPOCH) * 1000)
    : new Date();
  const generatedAt = now.toISOString();
  const catalogVersion = process.env.CATALOG_VERSION || `${generatedAt.slice(0, 10)}-${sha256.slice(0, 8)}`;

  rmSync(DIST_DIR, { recursive: true, force: true });
  mkdirSync(join(DIST_DIR, 'blueprints'), { recursive: true });
  mkdirSync(join(DIST_DIR, 'schema'), { recursive: true });

  const catalog = {
    schemaVersion: 'servus-catalog/v1',
    catalogVersion,
    generatedAt,
    sha256,
    templates: catalogTemplates,
  };

  writeFileSync(join(DIST_DIR, 'catalog.json'), JSON.stringify(catalog, null, 2) + '\n');
  copyFileSync(SCHEMA_SRC, join(DIST_DIR, 'schema', 'servus-blueprint-v1.schema.json'));

  for (const blueprint of catalogTemplates) {
    const out = { $schema: PUBLIC_SCHEMA_URL, ...blueprint };
    writeFileSync(join(DIST_DIR, 'blueprints', `${blueprint.id}.json`), JSON.stringify(out, null, 2) + '\n');
  }

  writeFileSync(
    join(DIST_DIR, '_headers'),
    [
      '/catalog.json',
      '  Access-Control-Allow-Origin: *',
      '  Cache-Control: public, max-age=300, stale-while-revalidate=3600',
      '  Content-Type: application/json; charset=utf-8',
      '',
      '/blueprints/*',
      '  Access-Control-Allow-Origin: *',
      '  Cache-Control: public, max-age=300, stale-while-revalidate=3600',
      '  Content-Type: application/json; charset=utf-8',
      '',
      '/schema/*',
      '  Access-Control-Allow-Origin: *',
      '  Cache-Control: public, max-age=3600',
      '  Content-Type: application/json; charset=utf-8',
      '',
    ].join('\n'),
  );

  const listItems = catalogTemplates
    .map(
      bp =>
        `<li><strong>${escapeHtml(bp.name)}</strong> (<code>${escapeHtml(bp.id)}</code>, ${escapeHtml(bp.version)}) - ${escapeHtml(bp.tagline)} - <a href="/blueprints/${encodeURIComponent(bp.id)}.json">blueprint.json</a></li>`,
    )
    .join('\n      ');

  writeFileSync(
    join(DIST_DIR, 'index.html'),
    `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Servus Blueprints Catalog</title>
  <style>
    body { font-family: ui-sans-serif, system-ui, sans-serif; max-width: 780px; margin: 2.5rem auto; padding: 0 1rem; line-height: 1.5; color: #111; }
    code { background: #f3f4f6; padding: 0.1rem 0.35rem; border-radius: 4px; }
    li { margin: 0.45rem 0; }
  </style>
</head>
<body>
  <h1>Servus Blueprints Catalog</h1>
  <p>Static <code>servus-catalog/v1</code> distribution for Servus Panel.</p>
  <ul>
    <li>Catalog JSON: <a href="/catalog.json">/catalog.json</a> (version <code>${escapeHtml(catalogVersion)}</code>, sha256 <code>${escapeHtml(sha256.slice(0, 16))}...</code>)</li>
    <li>Blueprint Schema: <a href="/schema/servus-blueprint-v1.schema.json">/schema/servus-blueprint-v1.schema.json</a></li>
  </ul>
  <h2>Blueprints (${catalogTemplates.length})</h2>
  <ul>
      ${listItems}
  </ul>
</body>
</html>
`,
  );

  console.log(`Built dist/catalog.json (${catalogTemplates.length} templates, sha256=${sha256})`);
}

main();
