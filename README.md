# SemakBelian

SemakBelian is a local procurement reconciliation prototype for Malaysian food and beverage businesses. It compares a purchase order, a delivery order and a supplier invoice, then lets finance review the evidence before approval.

## Development

Use Node.js 22 or later and npm. From the repository root:

```sh
npm ci
npm test
npm run build
npm start
```

Open http://127.0.0.1:3001. To develop with live reload, run `npm run backend` and `npm run frontend` in separate terminals and open http://localhost:5173.

The three synthetic sample PDFs are in `backend/demo-data/`. Upload PO-1001, DO-1001 and INV-1001 together. The expected total reference amount is RM980 and the invoice difference is RM180. The difference consists of RM90 in excess quantity and RM90 in unit-price difference. Open the audit, place the unresolved invoice on hold and download the CSV.

## Local image extraction

English OCR for PNG, JPEG and scanned PDF pages runs on the server using Tesseract.js and bundled English language data. File contents stay on the server. Set `OCR_ENABLED=0` to disable OCR. To use a native Tesseract installation with additional language packs, set `TESSERACT_PATH` and `TESSERACT_LANGUAGES` in `backend/.env`.

After building, run `node backend/demo-data/verify-release.mjs --ocr` to verify the digital PDF workflow and the bundled synthetic PNG, JPEG and scan fixtures. Real supplier documents and mixed-language scans still need pilot testing.

## Persistent workspaces

Without a database setting the app starts in demo mode on an in-memory database, which is emptied when the server stops. The in-memory database needs about 800 MiB at start, so on a small server (512 MiB) run the demo on PostgreSQL instead: set `DATABASE_URL` and `SEMAK_DEMO=1` for a public demo without sign-in that refills itself with sample checks and resets daily at 03:00 Malaysia time (see `docs/deployment.md`). The backend reads `backend/.env` and the root `.env.local` that `neon init` writes (see `docs/deployment.md` for the team's Neon project). For persistent local workspaces, set `PGLITE_DIR=.semak-data` in `backend/.env`. For a separate PostgreSQL server use `DATABASE_URL` instead. Configure `SEMAK_TENANTS` as a JSON array of unique workspace IDs and unique random tokens of at least 32 characters. Keep tokens in the local environment or deployment secrets. Persistent mode accepts a workspace token on the sign-in page or as a Bearer token at the API. The token signs in as the workspace owner, who adds personal accounts under **People**: each person then signs in with email and password, and approvals and corrections are recorded under their own name. Roles: **admin** (everything, manages people), **finance** (checks and approves or holds in every branch), **branch manager** (checks deliveries for their own branches only; cannot approve or hold). The app shows the most recent 30 reconciliations the person may see. In demo mode, accounts can be tried too: add them under People, then use *Sign in with an account*.

After compiling, run `node backend/demo-data/verify-persistence.mjs` to test two synthetic workspaces on a disk-backed PostgreSQL engine. It verifies record and document recovery after restart, finance decisions, price histories, activity logs and isolation.

Every mode stores data in the business tables of `backend/database/migrations/001_core_schema.sql`: reconciliations, documents and their original files, lines, evidence, corrections, audit runs, findings, reviews, approved invoice keys, prices and agent logs, each with the workspace's `org_id`. The server applies new migration files at start-up. Each request reads only the records it needs and saves its changes in one transaction; a write is checked against the version of the record it read, so edits to different records never block each other. A supplier invoice number can be approved once per workspace, enforced by a unique key even when two approvals race.

Data from the first persistent version (one JSONB snapshot per workspace in `semak_workspace_state`) is moved into the business tables automatically at the first start, and the old table is kept as `semak_workspace_state_v1`. `npm run verify:migration` checks that move against real v1 data in `backend/demo-data/fixtures/`: every record, file, CSV, price and log must match what v1 served.

To verify a separate PostgreSQL server, run `DATABASE_URL=postgres://user:password@host:5432/database node backend/demo-data/verify-postgres.mjs` after building. Managed providers usually need `?sslmode=require` at the end of the URL. The script creates two synthetic workspaces with fresh IDs, uploads the three sample PDFs, checks the RM180 difference, hold, CSV, approval, duplicate-invoice block and price history, then restarts the app and checks that records, original PDFs, CSV and prices are recovered and that neither workspace can open the other's data. It deletes its two workspaces at the end unless `KEEP_VERIFY_DATA=1` is set. Set `RESTART_DATABASE_COMMAND` to a shell command that restarts PostgreSQL to also check that the running app reconnects.

A dedicated PostgreSQL instance, per-user roles, and private object storage still need deployment work and validation before using real supplier documents.

## AI with ILMU

The three agents use the [ILMU API](https://docs.ilmu.ai) (YTL AI Labs, hosted in Malaysia). The rule engine still calculates every amount; the model reads, matches and writes, and finance decides.

| Agent | What ILMU does | Guard |
|---|---|---|
| Document Agent | Reads scanned pages and photos (`ilmu-vision-v1.3`), then the rule-based parser reads the rows. Falls back to local OCR. | The transcription is flagged for review against the original. |
| Document Agent | Suggests which PO line a differently named line is ("Minyak Masak 5L" for "Cooking Oil 5L"). | Only names, quantities and units are sent. Suggestions change nothing until finance applies them. |
| Audit Agent | Drafts an explanation of each finding and a message to the supplier, in English, Bahasa Malaysia or Chinese. | A draft with any amount, decimal or percentage the engine did not calculate is refused. Nothing is saved or sent. |
| Intelligence Agent | Writes purchasing analysis and negotiation points from approved prices. | Price facts are computed from approved invoices and shown with the text; other figures are refused. |

- Set `ILMU_API_KEY` in `backend/.env` (see `.env.example`). Without it the AI buttons are hidden and everything else works; if ILMU fails, the request answers `503 AI_UNAVAILABLE` and the workflow carries on.
- `ILMU_MODEL` defaults to `ilmu-mini-v3.3`, available on pay-as-you-go; `nemo-super` needs a Claw plan. `ILMU_VISION_MODEL=off` keeps scans on local OCR.
- Every request sends `X-ILMU-No-Capture: true`, so ILMU keeps the usage record but not the content.
- `ILMU_API_KEY=sk-... npm run verify:ilmu` checks all four features with a real key and synthetic documents, for a few sen. Behind an HTTPS proxy also set `NODE_USE_ENV_PROXY=1`.

## API contract

`docs/openapi.json` describes the API the server implements, including the error code table and the typical call sequence. Build against it. The earlier target design is kept in `docs/openapi-target.json`.

- Every record write except upload and audit requires `expectedRevision`, the `revision` you last read. An old revision returns `409 REVISION_CONFLICT` with the current revision and status.
- Write endpoints accept an optional `Idempotency-Key` header. A retry with the same key and request returns the first response with `Idempotent-Replayed: true`; the same key with a different request returns `409 IDEMPOTENCY_KEY_REUSED`.
- Every error has `code`, `message` and `requestId`, and every response carries `X-Request-Id`.

## Checks

After `npm run build`:

```sh
npm run verify            # contract, PGlite persistence and release checks
npm run verify:postgres   # needs DATABASE_URL, see above
```

To deploy the team test environment on Render and check it with two workspaces, follow `docs/deployment.md`. `backend/demo-data/verify-deployment.mjs` runs the acceptance flow against any deployed URL, before and after a restart.

`npm run verify:contract` checks that every route is documented and that every status, error code and response body matches `docs/openapi.json`, including replayed and conflicting writes and five concurrent edits.
