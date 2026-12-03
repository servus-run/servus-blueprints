# servus-blueprints

Public open-source catalog of 1-click application blueprints (`servus-blueprint/v1`) for Servus Panel.

## How it works

Each directory under `blueprints/<id>/` contains a typed `blueprint.json` document defining container images, pinned tags, generated secrets, HTTP domain slots, resource profiles, optional inline config files, and user inputs.

CI validates every blueprint against Compose parsing rules and builds a static `dist/` bundle deployed to `https://blueprints.servus.run` (also aliased at `https://blueprint.servus.run`):

- `/catalog.json`: Signed/hashed `servus-catalog/v1` index fetched by Servus Panel
- `/blueprints/<id>.json`: Individual blueprint files you can inspect, fork, or paste into Servus Panel
- `/schema/servus-blueprint-v1.schema.json`: JSON Schema (Draft 2020-12) for editor validation

## Repository layout

- `blueprints/<id>/blueprint.json` - Application blueprint definitions
- `schema/servus-blueprint-v1.schema.json` - Blueprint JSON Schema
- `scripts/validate.mjs` - Strict static validator and `docker compose` check
- `scripts/build-catalog.mjs` - Deterministic static catalog compiler (`dist/`)
- `wrangler.jsonc` - Cloudflare Workers Static Assets deployment config

## Commands

Requires Node.js 22+ and Docker Compose v2+ (only for `--docker`).

```bash
# Static validation of all blueprints
node scripts/validate.mjs

# Static validation + synthetic Docker Compose config verification
node scripts/validate.mjs --docker

# Compile static catalog output into dist/
node scripts/build-catalog.mjs
```

## Connecting a Servus Panel

Servus Panel fetches `https://blueprints.servus.run/catalog.json` by default. You can point it to any fork or mirror with:

```bash
PANEL_TEMPLATES_CATALOG_URL=https://blueprints.example.com/catalog.json
```

You can also paste any single blueprint JSON or YAML directly inside the Servus Panel **Templates -> Paste Blueprint** view and deploy it without adding it to a remote catalog first.

## Cloudflare deployment

Deploy manually with Wrangler:

```bash
npm run deploy
```

For automatic GitHub Actions deployment on push to `main`, configure `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in repository secrets.

## Contributing a blueprint

1. Create `blueprints/<id>/blueprint.json` where `<id>` matches `^[a-z0-9][a-z0-9-]{1,40}$`.
2. Pin every container image to an explicit version tag or `@sha256:...` digest (`:latest` is rejected).
3. Include realistic `Compact` and `Standard` (or equivalent) resource profiles and sensible `default` inputs.
4. Keep sensitive values out of repository defaults by declaring them under `secrets`.
5. Use only relative container targets under `volumes` and `files` (no host bind mounts, sockets, or privileged flags).
6. Verify locally with `node scripts/validate.mjs --docker && node scripts/build-catalog.mjs`.

## License

MIT. See [LICENSE](./LICENSE).
