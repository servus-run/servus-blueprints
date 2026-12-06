# servus-blueprints

Public open-source catalog of 1-click application blueprints (`servus-blueprint/v1`) for [Servus Panel](https://servus.run).

Together with the templates bundled inside the panel installer, Servus ships 20 official application templates. Ten remote blueprints live in this repository, and ten built-in templates ship offline inside every Servus Panel release under **Projects -> Templates**.

## Web catalog (`blueprints.servus.run`)

On every push to `main`, CI validates the blueprints against Docker Compose rules and publishes `dist/` to Cloudflare Workers Static Assets at `https://blueprints.servus.run` (aliased at `https://blueprint.servus.run`):

- `/`: Interactive catalog UI listing all 20 official templates (10 remote + 10 built-in), live search, category and source filters, Compact/Standard/Performance resource profile previews, Light/Dark/System color modes, and one-click `Copy Blueprint JSON`
- `/catalog.json`: Hashed `servus-catalog/v1` index synced by Servus Panel
- `/blueprints/<id>.json`: Standalone remote blueprint documents ready to inspect, fork, or paste into Servus Panel
- `/schema/servus-blueprint-v1.schema.json`: JSON Schema (Draft 2020-12) for local validation and editor autocomplete

## What is included (20 official templates)

### Remote blueprints in this repository (10)

Servus Panel fetches these from `/catalog.json`. You can also copy any blueprint JSON from `blueprints.servus.run` or `/blueprints/<id>.json` and deploy it directly from **Servus Panel -> Project -> Templates -> Paste Blueprint**.

- `directus` - Directus headless CMS and SQL API studio (PostgreSQL 17 or MariaDB 11.4 + optional Redis)
- `docmost` - Collaborative team wiki and docs (PostgreSQL 17 + Redis)
- `forgejo` - Rootless Git forge, issues, and pull requests (PostgreSQL 17)
- `ghost` - Ghost publishing, memberships, and newsletters (MySQL 8.4)
- `listmonk` - Newsletter and mailing list engine (PostgreSQL 17)
- `meilisearch` - Full-text and vector search engine with generated master API key
- `nginx-site` - Hardened Nginx static site starter with inline server config and HTML
- `nocodb` - Open-source spreadsheet database UI (PostgreSQL 17 + Redis)
- `planka` - Realtime Kanban boards and project workspace (PostgreSQL 17)
- `vikunja` - Task lists, Kanban boards, and Gantt timelines (MariaDB 11.4)

### Built-in blueprints inside Servus Panel (10)

These ship inside every Servus Panel binary under **Projects -> Templates**, so they work on day one without external catalog sync:

- `wordpress`, `n8n`, `uptime-kuma`, `grafana`, `minio`, `umami`, `pocketbase`, `vaultwarden`, `gitea`, `metabase`

## How it works

Each folder under `blueprints/<id>/` holds a typed `blueprint.json` manifest. It pins container image tags, declares generated secrets, sets HTTP domain slots, defines resource profiles (`Compact`, `Standard`, `Performance`), and optionally embeds inline config files and user form inputs.

When you deploy from a blueprint, Servus Panel renders placeholders like `{{secrets.dbPassword}}` or `{{domains.primary.url}}` into isolated project containers or Compose workloads. Sensitive credentials stay out of git and are generated per installation on your host.

## Repository layout

- `blueprints/<id>/blueprint.json` - Application blueprint definitions
- `schema/servus-blueprint-v1.schema.json` - Blueprint JSON Schema
- `scripts/validate.mjs` - Strict static validator and `docker compose` check
- `scripts/catalog-ui.mjs` - Self-contained HTML/CSS/JS generator for `dist/index.html`
- `scripts/build-catalog.mjs` - Deterministic static catalog compiler (`dist/`)
- `wrangler.jsonc` - Cloudflare Workers Static Assets deployment config

## Commands

Requires Node.js 22+ and Docker Compose v2+ (only needed for `--docker`).

```bash
# Static validation of all blueprints
node scripts/validate.mjs

# Static validation + synthetic Docker Compose config verification
node scripts/validate.mjs --docker

# Compile static catalog JSON and dist/index.html web UI
node scripts/build-catalog.mjs
```

## Connecting a Servus Panel

Servus Panel polls `https://blueprints.servus.run/catalog.json` by default. Point your panel host to a fork or mirror by setting:

```bash
PANEL_TEMPLATES_CATALOG_URL=https://blueprints.example.com/catalog.json
```

To test or deploy a single blueprint without hosting a full catalog, open **Servus Panel -> Project -> Templates -> Paste Blueprint** and paste either JSON or YAML directly.

## Cloudflare deployment

Deploy manually with Wrangler:

```bash
npm run deploy
```

Automatic GitHub Actions deploys run on push to `main` when `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are set in repository secrets.

## Contributing a blueprint

1. Create `blueprints/<id>/blueprint.json` where `<id>` matches `^[a-z0-9][a-z0-9-]{1,40}$`.
2. Pin every container image to a specific version tag or `@sha256:...` digest (`:latest` is rejected).
3. Define `Compact`, `Standard`, and `Performance` (or equivalent) resource profiles with sensible `default` inputs.
4. Declare passwords, keys, and tokens under `secrets` instead of hardcoding defaults.
5. Keep `volumes` and `files` strictly on container-relative targets (no host bind mounts, sockets, or privileged flags).
6. Run `node scripts/validate.mjs --docker && node scripts/build-catalog.mjs` before opening a pull request.

## License

MIT. See [LICENSE](./LICENSE).
