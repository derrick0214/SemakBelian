-- SemakBelian business tables (implementation-contract.md §3).
-- Applied by the server at start-up (services/migrations.service.ts) and recorded in schema_migrations.
--
-- Differences from the first draft of this file, which never ran:
-- * organizations carry org_key, the workspace ID from SEMAK_TENANTS (e.g. "cafe-a").
-- * There are no personal accounts yet, so people are recorded as text (created_by, reviewed_by,
--   changed_by, confirmed_by). memberships exists for when accounts arrive.
-- * Branches and suppliers are the codes typed on upload, created on first use.
-- * Products are matched by product_key text, as the rule engine does; products and
--   supplier_product_aliases exist for the catalogue but are not required yet.
-- * Original files are stored in document_files (bytea) until private object storage is added;
--   documents.storage_key names where the bytes live.
-- * Document dates are kept as printed (text); the purchase date of a price is a real date.
-- * Every business table carries org_id, and every query filters on it.

create table organizations (
  org_id uuid primary key default gen_random_uuid(),
  org_key text not null unique,
  org_name text not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now()
);

create table memberships (
  org_id uuid not null references organizations(org_id),
  user_id uuid not null,
  role text not null check (role in ('finance', 'viewer')),
  primary key (org_id, user_id)
);

create table branches (
  branch_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  branch_code text not null,
  unique (org_id, branch_id)
);

create table suppliers (
  supplier_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  supplier_code text not null,
  unique (org_id, supplier_id)
);

create unique index branches_code on branches (org_id, lower(branch_code));
create unique index suppliers_code on suppliers (org_id, lower(supplier_code));

create table products (
  product_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  name text not null,
  specification text not null default '',
  base_unit text not null,
  unique (org_id, name, specification)
);

create table supplier_product_aliases (
  alias_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  supplier_id uuid not null references suppliers(supplier_id),
  product_id uuid not null references products(product_id),
  alias text not null,
  raw_unit text not null,
  conversion_numerator numeric not null check (conversion_numerator > 0),
  conversion_denominator numeric not null check (conversion_denominator > 0),
  confirmed_by text not null,
  confirmed_at timestamptz not null default now(),
  evidence_ref text,
  unique (org_id, supplier_id, alias, raw_unit)
);

create table reconciliations (
  reconciliation_id uuid primary key,
  org_id uuid not null references organizations(org_id),
  branch_id uuid not null,
  supplier_id uuid not null,
  -- The codes as typed on upload; branch_id and supplier_id match them case-insensitively.
  branch_code text not null,
  supplier_code text not null,
  status text not null check (status in ('extracting', 'input_review', 'auditing', 'finance_review', 'approved', 'on_hold', 'failed')),
  revision integer not null check (revision >= 1),
  input_version integer not null check (input_version >= 1),
  rule_version text not null,
  current_snapshot jsonb,
  current_audit_run_id uuid,
  -- Optimistic lock for concurrent requests, separate from the API revision.
  lock_version integer not null default 1,
  created_by text,
  created_at timestamptz not null,
  updated_at timestamptz not null default now(),
  unique (org_id, reconciliation_id),
  foreign key (org_id, branch_id) references branches(org_id, branch_id),
  foreign key (org_id, supplier_id) references suppliers(org_id, supplier_id)
);
create index reconciliations_recent on reconciliations (org_id, created_at desc);

create table documents (
  document_id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  reconciliation_id uuid not null,
  role text not null check (role in ('po', 'do', 'invoice')),
  storage_key text,
  sha256 text,
  mime_type text,
  original_name text,
  document_number text,
  po_reference text,
  document_date text,
  extraction_source text check (extraction_source in ('pdf_text', 'ocr', 'ai_vision', 'manual_review')),
  missing_fields text[] not null default '{}',
  needs_manual_review boolean not null default false,
  line_count integer not null default 0,
  extraction_error text,
  receipt_verified boolean not null default false,
  unique (org_id, reconciliation_id, role),
  foreign key (org_id, reconciliation_id) references reconciliations(org_id, reconciliation_id) on delete cascade
);

-- Original uploads. Bytes never leave the server except through the authorised preview route.
create table document_files (
  document_id uuid primary key references documents(document_id) on delete cascade,
  content bytea not null
);

-- The current input lines. Corrections replace them; input_changes keeps every earlier value.
create table document_lines (
  line_id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(document_id) on delete cascade,
  line_number integer not null,
  raw_name text not null,
  supplier_sku text,
  product_key text,
  product_id uuid references products(product_id),
  quantity numeric,
  unit text,
  unit_price numeric,
  net_amount numeric,
  unique (document_id, line_number)
);

create table field_evidence (
  evidence_id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  document_id uuid not null references documents(document_id) on delete cascade,
  sequence integer not null,
  line_number integer not null,
  page_number integer not null check (page_number >= 1),
  source_text text not null,
  unique (document_id, sequence)
);

create table input_changes (
  change_id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  reconciliation_id uuid not null,
  sequence integer not null,
  input_version integer,
  role text not null,
  line_number integer not null,
  field text not null,
  old_value text,
  new_value text not null,
  reason text,
  changed_by text not null,
  changed_at timestamptz not null,
  unique (reconciliation_id, sequence),
  foreign key (org_id, reconciliation_id) references reconciliations(org_id, reconciliation_id) on delete cascade
);

-- Finance-confirmed packaging conversions for one reconciliation (e.g. 1 CTN = 12 BTL).
create table unit_conversions (
  org_id uuid not null,
  reconciliation_id uuid not null,
  product_key text not null,
  from_unit text not null,
  to_unit text not null,
  numerator numeric not null check (numerator > 0),
  denominator numeric not null check (denominator > 0),
  confirmed_by text not null,
  primary key (reconciliation_id, product_key),
  foreign key (org_id, reconciliation_id) references reconciliations(org_id, reconciliation_id) on delete cascade
);

-- One row per audit run. The snapshot, findings and investigation are kept as written and never updated.
create table audit_runs (
  audit_run_id uuid primary key,
  org_id uuid not null,
  reconciliation_id uuid not null,
  input_version integer not null,
  rule_version text not null,
  snapshot jsonb not null,
  investigated_findings jsonb not null,
  blockers jsonb not null,
  created_at timestamptz not null default now(),
  unique (org_id, audit_run_id),
  foreign key (org_id, reconciliation_id) references reconciliations(org_id, reconciliation_id) on delete cascade
);

-- Findings as rows, for reporting across reconciliations.
create table findings (
  finding_id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  audit_run_id uuid not null references audit_runs(audit_run_id) on delete cascade,
  finding_type text not null,
  product_key text not null,
  quantity_delta numeric,
  po_unit_price numeric,
  invoice_unit_price numeric,
  amount numeric not null,
  description text not null,
  unique (audit_run_id, finding_type, product_key)
);

create table finance_reviews (
  review_id uuid primary key default gen_random_uuid(),
  org_id uuid not null,
  reconciliation_id uuid not null,
  audit_run_id uuid not null references audit_runs(audit_run_id) on delete cascade,
  reviewed_by text not null,
  decision text not null check (decision in ('approve', 'hold')),
  decided_at timestamptz not null,
  note text,
  unique (audit_run_id),
  foreign key (org_id, reconciliation_id) references reconciliations(org_id, reconciliation_id) on delete cascade
);

create table finding_decisions (
  review_id uuid not null references finance_reviews(review_id) on delete cascade,
  sequence integer not null,
  finding_id uuid not null references findings(finding_id) on delete cascade,
  status text not null check (status in ('confirmed', 'needs_information', 'explained', 'hold')),
  note text,
  primary key (review_id, finding_id)
);

-- One approval per supplier invoice number in a workspace; the unique key stops two approvals racing.
create table approved_invoice_keys (
  org_id uuid not null references organizations(org_id),
  supplier_id uuid not null,
  normalized_invoice_number text not null,
  reconciliation_id uuid not null,
  claimed_at timestamptz not null default now(),
  primary key (org_id, supplier_id, normalized_invoice_number),
  foreign key (org_id, supplier_id) references suppliers(org_id, supplier_id),
  foreign key (org_id, reconciliation_id) references reconciliations(org_id, reconciliation_id) on delete cascade
);

create table price_observations (
  price_observation_id uuid primary key,
  seq bigint generated by default as identity,
  org_id uuid not null,
  branch_id uuid not null,
  supplier_id uuid not null,
  branch_code text not null,
  supplier_code text not null,
  product_key text not null,
  product_id uuid references products(product_id),
  reconciliation_id uuid,
  source_ref text not null,
  quantity numeric not null,
  unit text not null,
  unit_price numeric not null check (unit_price > 0),
  currency text not null default 'MYR',
  pricing_basis text not null,
  purchase_date date not null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  unique (org_id, source_ref),
  foreign key (org_id, branch_id) references branches(org_id, branch_id),
  foreign key (org_id, supplier_id) references suppliers(org_id, supplier_id)
);
create index price_observations_by_org on price_observations (org_id, seq);

create table agent_tasks (
  task_id uuid primary key,
  seq bigint generated by default as identity,
  org_id uuid not null references organizations(org_id),
  reconciliation_id uuid,
  task_type text not null check (task_type in ('document', 'audit', 'intelligence')),
  input_version integer,
  attempt integer not null,
  status text not null check (status in ('queued', 'running', 'completed', 'failed')),
  error_message text,
  created_at timestamptz not null,
  completed_at timestamptz
);
create index agent_tasks_by_org on agent_tasks (org_id, seq);

create table agent_tool_events (
  event_id text primary key,
  task_id uuid not null references agent_tasks(task_id) on delete cascade,
  sequence integer not null,
  tool_name text not null,
  result_summary jsonb not null,
  status text not null check (status in ('completed', 'failed')),
  created_at timestamptz not null,
  unique (task_id, sequence)
);

create table idempotency_records (
  org_id uuid not null references organizations(org_id),
  scope text not null,
  request_fingerprint text not null,
  response_status integer not null,
  response_body jsonb not null,
  created_at timestamptz not null,
  primary key (org_id, scope)
);
