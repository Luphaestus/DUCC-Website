# DUCC Website

## Technical Stack
- Node.js / TypeScript
- Fastify / MySQL
- SolidJS / Vite
- SASS / PicoCSS
- Docker / Caddy
- Vitest

## Installation
```bash
npm install
npm run db:init
```

## Commands
- `npm run dev`: Vite watch build and Nodemon server (run `npm run dev:seed` first to populate sample data).
- `npm test`: Executes the Vitest suite against the MySQL test database.
- `npm run sass:build`: Compiles SASS to public directory.
- `npm run apidoc`: Generates the API documentation html file from the openapi.json file.

## Hosting from this machine (`ducc.zakros.in`)

Serves the app from this machine on the public internet through a Cloudflare
Tunnel. Cloudflare terminates TLS with a real edge certificate and reaches the
app over an outbound tunnel connection, so no port forwarding is involved and
the app stays bound to loopback (`HOST=127.0.0.1` in `.env`).

### Cloudflare Tunnel

Zero Trust -> Networks -> Tunnels -> (your tunnel) -> Public Hostnames:

| Field | Value |
|---|---|
| Subdomain | `ducc` |
| Domain | `zakros.in` |
| Path | (leave empty) |
| Service type | `HTTP` |
| Service URL | `127.0.0.1:3000` |

Use HTTP, never HTTPS: the origin speaks plain HTTP and TLS ends at the
Cloudflare edge. No `A` record is needed — the tunnel publishes a `CNAME` for
`ducc` pointing at `<tunnel-id>.cfargotunnel.com`. If `cloudflared` runs in a
container instead, use `host.docker.internal:3000`.

On this path Caddy is not used, so [`Caddyfile.local`](Caddyfile.local:1) is
inert; it exists only for the alternative "Caddy + port forwarding" setup.
Enable HSTS in Cloudflare (SSL/TLS -> Edge Certificates -> HSTS) instead of
relying on Caddy headers.

### Run

```bash
npm run sass:build
npm run build:client
npm start
```

`npm start` runs in production mode (`NODE_ENV=prod` in `.env`), which enables
CSRF protection, rate limiting, and `Secure` session cookies. Do not expose
`npm run dev` publicly: it disables rate limiting and injects the LiveReload
snippet.

### Resource budget

The Docker Compose services have hard memory limits totaling 768 MiB:

| Service | Memory limit | CPU limit |
|---|---:|---:|
| App | 384 MiB | 1 CPU |
| MySQL | 336 MiB | 0.75 CPU |
| Caddy | 48 MiB | 0.25 CPU |

This leaves about 256 MiB for the Docker daemon and host OS on a 1 GiB Droplet.
The deployment host is also expected to have swap configured as additional
out-of-memory headroom; swap is not physical RAM and sustained swapping can
significantly hurt response times.
The Node heap is capped at 256 MiB. MySQL's buffer pool and connection count
are also bounded, and the app uses an 8-connection database pool with a bounded
queue. Uploads are limited to 11 MiB; PDF, DOCX, and text extraction plus its
database write are serialized, and parser dependencies are loaded only when
needed. The largest PDF currently in `data/files/` is about 10.58 MiB.

These are container limits, not a guarantee that every workload completes
without an out-of-memory kill. Host and Docker overhead varies; measure the
deployed stack under representative traffic before sizing the DigitalOcean
Droplet.

### Before exposing it

- Reseed the database with `npx tsx server/db/init/init.ts --reseed`. Development
  seeding creates 50 accounts whose password is `password`, several holding
  privileged club roles. This is destructive.
- Set a real `SESSION_SECRET`, and keep `.env` and `Caddyfile.local` untracked.
- Configure email credentials, otherwise signup and password resets cannot send.
- Optionally protect `/admin*` with a Cloudflare Access policy.

## Theming

Every themeable decision lives in `src/theme/`:

- `_families.scss` — token values for each family (`labs`, `ducc`, `corporate`, `material`, `apple`, `windows`), light and dark. `labs` is the default: the Google Labs language (warm cream canvas, pastel aurora, Google Sans, near-black pill actions, 24/32px shapes). `ducc` preserves the club's original purple glassmorphism look.
- `_labs.scss` — the Labs structural layer: floating pill navigation, hero scale, card and form treatments, tables, modals, footer, motion, and responsive rhythm, all scoped to `[data-theme="labs"]`.
- `_tokens.scss` — shared scales (spacing, type, motion), legacy aliases, and the `:root[data-theme]` / `[data-color-scheme]` emission.
- `_pico-bridge.scss` — maps Pico's internal variables onto the tokens so its widgets follow the active scheme.
- `_base.scss`, `_components.scss` — element-level rules and the theme-switcher styling.

`src/styles.scss` imports the theme layer last so its variables and rules win ties against the component partials. Components consume `--color-*`, `--space-*`, `--font-*`, `--border-radius-*`, `--shadow-*` and `--duration-*`; the older `--colour-*`, `--glass-*` and `--table-*` names remain as aliases.

### Switching

`src/client/utils/theme.ts` is the single entry point:

```ts
import { setThemeChoice, setSchemeChoice } from "@/utils/theme";

setThemeChoice("material"); // ducc | corporate | material | apple | windows | auto
setSchemeChoice("dark");    // light | dark | auto
```

- The default family is `labs`.
- `auto` selects a family from the user agent: Material on Android, Apple on iOS/iPadOS/macOS, Fluent on Windows, Corporate elsewhere.
- `scheme: auto` leaves the attribute unset so `prefers-color-scheme` drives light/dark natively; an explicit scheme sets `data-color-scheme`.
- Choices persist in `localStorage` (`ducc.theme`, `ducc.scheme`) and are applied before first paint by the inline script in `src/client/index.html`.
- The picker is rendered in the footer, so it is available on every screen.
- The Labs family also mounts `src/client/components/LabsBackdrop.tsx`: drifting CSS aurora glows plus a canvas of spring-physics orbs that repel the pointer. It honours `prefers-reduced-motion`, pauses when the tab is hidden, and is not mounted for other families.

## Deployment
This is optional and is only intended for deploying to a remote server (It allows local testing, without pushing to the server).

Deployment requires a `.env.deploy` file containing `SERVER_IP`, `SERVER_PASSWORD`, and `DOMAIN_NAME`.

### Flags
- `-d, --dev`: Sets NODE_ENV=dev (equivalent to running with `npm run dev`).
- `-c, --clear`: Removes remote data/ directory before deployment. (Use with caution!)
- `-l, --logs`: Streams remote docker logs.
- `-h, --help`: Displays usage information.

## Directory Structure
- `src/client/`: SolidJS application, components, pages, state, and utilities.
- `src/partials/` and `src/theme/`: Sass components and theme definitions.
- `public/`: Static assets served by the backend.
- `server/api/`: Fastify route modules, grouped by domain and access area.
- `server/db/`: Domain database modules plus schema, migrations, and seed data.
- `server/misc/`: Shared server utilities and background jobs.
- `server/emails/`: Email providers, templates, and delivery helpers.
- `tests/`: API, database, rules, and client tests.
- `Caddyfile`: Reverse proxy and TLS configuration.
- `Dockerfile`: Container image definition.
- `docker-compose.yml`: Service definitions.

## API Documentation
The API documentation is generated from `public/openapi.json`.
- View the documentation: [public/openapi.html](https://luphaestus.github.io/DUCC-Website/public/openapi.html)
- Regenerate documentation: `npm run apidoc`

## License
Apache-2.0