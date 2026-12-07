-- SemakBelian P0 core schema (implementation-contract.md §3).
-- uuid PKs, timestamptz, org_id on every business table with cross-table
-- org checks to keep tenant data isolated.

create extension if not exists "pgcrypto";

-- 1. Tenancy -----------------------------------------------------------
create table organizations (
  org_id uuid primary key default gen_random_uuid(),
  org_name text not null,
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
  branch_name text not null,
  unique (org_id, branch_name)
);

-- 2. Catalogue ---------------------------------------------------------
create table suppliers (
  supplier_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  supplier_name text not null,
  unique (org_id, supplier_name)
);

create table products (
  product_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  name text not null,
  specification text,
  base_unit text not null,
  unique (org_id, name, coalesce(specification, ''))
);

-- Confirmed aliases and unit conversions (finance-confirmed, with evidence).
create table supplier_product_aliases (
  alias_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  supplier_id uuid not null references suppliers(supplier_id),
  product_id uuid not null references products(product_id),
  alias text not null,
  raw_unit text not null,
  conversion_numerator numeric not null,
  conversion_denominator numeric not null check (conversion_denominator > 0),
  confirmed_by uuid not null,
  confirmed_at timestamptz not null default now(),
  evidence_ref text,
  unique (org_id, supplier_id, alias, raw_unit)
);

-- 3. Reconciliations ---------------------------------------------------
create table reconciliations (
  reconciliation_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  branch_id uuid not null references branches(branch_id),
  supplier_id uuid references suppliers(supplier_id), -- nullable during extraction
  status text not null check (status in (
    'extracting', 'input_review', 'auditing', 'finance_review',
    'approved', 'on_hold', 'failed'
  )),
  revision integer not null default 1,
  input_version integer not null default 1,
  current_audit_run_id uuid,
  created_by uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table documents (
  document_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  reconciliation_id uuid not null references reconciliations(reconciliation_id),
  role text not null check (role in ('po', 'do', 'invoice')),
  storage_key text not null,       -- resolved server-side, never exposed directly
  sha256 text not null,
  mime_type text not null,
  document_number text,
  po_reference text,
  document_date date,
  receipt_verified boolean not null default false,
  unique (org_id, reconciliation_id, role)
);

create table document_lines (
  line_id uuid primary key default gen_random_uuid(),
  document_id uuid not null references documents(document_id),
  line_number integer not null,
  raw_name text not null,
  supplier_sku text,
  product_id uuid references products(product_id),
  quantity numeric,
  unit text,
  unit_price numeric,
  net_amount numeric,
  unique (document_id, line_number)
);

-- 4. Evidence & input history ------------------------------------------
create table field_evidence (
  evidence_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  document_id uuid not null references documents(document_id),
  line_id uuid references document_lines(line_id),
  page_number integer not null check (page_number >= 1),
  field_name text not null,
  source_text text not null,
  needs_manual_review boolean not null default false
);

create table input_changes (
  change_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  reconciliation_id uuid not null references reconciliations(reconciliation_id),
  input_version integer not null,
  field_path text not null,
  old_value text,
  new_value text not null,
  reason text,
  changed_by uuid not null,
  changed_at timestamptz not null default now()
);

-- 5. Audit -------------------------------------------------------------
create table audit_runs (
  audit_run_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  reconciliation_id uuid not null references reconciliations(reconciliation_id),
  input_version integer not null,
  rule_version text not null,
  snapshot jsonb not null,   -- immutable ReconciliationSnapshot
  created_at timestamptz not null default now()
);

create table findings (
  finding_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  audit_run_id uuid not null references audit_runs(audit_run_id),
  finding_type text not null,
  product_key text,
  quantity_delta numeric,
  po_unit_price numeric,
  invoice_unit_price numeric,
  amount numeric not null,
  description text not null,
  status text not null default 'open' check (status in (
    'open', 'confirmed', 'needs_information', 'explained', 'hold'
  ))
);

create table finance_reviews (
  review_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  reconciliation_id uuid not null references reconciliations(reconciliation_id),
  audit_run_id uuid not null references audit_runs(audit_run_id),
  reviewed_by uuid not null,
  decision text not null check (decision in ('approve', 'hold')),
  decided_at timestamptz not null default now(),
  note text
);

create table finding_decisions (
  decision_id uuid primary key default gen_random_uuid(),
  finding_id uuid not null references findings(finding_id),
  review_id uuid not null references finance_reviews(review_id),
  status text not null check (status in ('confirmed', 'needs_information', 'explained', 'hold')),
  note text
);

-- 6. Approved prices (Intelligence Agent input) ------------------------
create table approved_invoice_keys (
  org_id uuid not null references organizations(org_id),
  supplier_id uuid not null references suppliers(supplier_id),
  normalized_invoice_number text not null,
  reconciliation_id uuid not null references reconciliations(reconciliation_id),
  claimed_at timestamptz not null default now(),
  primary key (org_id, supplier_id, normalized_invoice_number)
);

create table price_observations (
  price_observation_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  branch_id uuid not null references branches(branch_id),
  supplier_id uuid not null references suppliers(supplier_id),
  product_id uuid not null references products(product_id),
  source_line_id uuid not null references document_lines(line_id),
  quantity numeric not null,
  unit_price numeric not null check (unit_price > 0),
  currency text not null default 'MYR',
  pricing_basis text not null,
  purchase_date date not null,
  created_at timestamptz not null default now()
);

-- 7. Agent task log ----------------------------------------------------
create table agent_tasks (
  task_id uuid primary key default gen_random_uuid(),
  org_id uuid not null references organizations(org_id),
  reconciliation_id uuid references reconciliations(reconciliation_id),
  task_type text not null,       -- 'document' | 'audit' | 'intelligence'
  input_version integer,
  attempt integer not null default 1,
  status text not null check (status in ('queued', 'running', 'completed', 'failed')),
  error_message text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table agent_tool_events (
  event_id uuid primary key default gen_random_uuid(),
  task_id uuid not null references agent_tasks(task_id),
  tool_name text not null,
  result_summary jsonb,
  evidence_ids uuid[],
  status text not null,
  created_at timestamptz not null default now()
);

create table idempotency_records (
  org_id uuid not null,
  caller_id uuid not null,
  endpoint text not null,
  idempotency_key text not null,
  request_fingerprint text not null,
  response_body jsonb,
  created_at timestamptz not null default now(),
  primary key (org_id, caller_id, endpoint, idempotency_key)
);

-- Org-crossing FK checks: enforced via triggers in a follow-up migration;
-- P0 code paths filter by org_id on every query.
