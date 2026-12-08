# Database migrations

The server applies the numbered `.sql` files in this folder at start-up, in name order, each once, and records them in
`schema_migrations` (`backend/src/services/database.service.ts`). Add a change as a new file, for example
`002_add_column.sql`; do not edit a file that has already run on a shared database.

- `001_core_schema.sql` — the business tables (implementation-contract.md §3), with notes on where they differ from the first draft.
- `002_accounts.sql` — personal accounts: users, roles in memberships (admin, finance, branch_manager, with branch codes), sessions, and the user id beside names on reconciliations and reviews.
- `003_more_documents.sql` — more document roles per check: a second and third delivery order, a return note and a credit note.
- `004_app_state.sql` — key-value settings kept between starts, such as when the public demo was last reset.
- `legacy/002_workspace_state.sql` — the v1 table (one JSONB snapshot per workspace). It is not applied any more. If an
  existing database has it, the server moves its data into the business tables at start-up
  (`legacy-migration.service.ts`) and renames it to `semak_workspace_state_v1`.

Statements are split on `;`, so do not use dollar-quoted function bodies in these files.
