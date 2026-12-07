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

Without a database setting the app starts in the in-memory demo mode. For persistent local workspaces, set `PGLITE_DIR=.semak-data` in `backend/.env`. For a separate PostgreSQL server use `DATABASE_URL` instead. Configure `SEMAK_TENANTS` as a JSON array of unique workspace IDs and unique random tokens of at least 32 characters. Keep tokens in the local environment or deployment secrets. Persistent mode accepts a workspace token on the sign-in page or as a Bearer token at the API. It shows the most recent 30 reconciliations for that workspace.

After compiling, run `node backend/demo-data/verify-persistence.mjs` to test two synthetic workspaces on a disk-backed PostgreSQL engine. It verifies record and document recovery after restart, finance decisions, price histories, activity logs and isolation. The persistent candidate uses a versioned JSONB snapshot per workspace, with concurrent writes checked against the saved version. The normalized business tables in migration 001 remain the target for production storage.

A dedicated PostgreSQL instance, per-user roles, and private object storage still need deployment work and validation before using real supplier documents. The OpenAPI file is the target interface and the local frontend calls the prototype routes.
