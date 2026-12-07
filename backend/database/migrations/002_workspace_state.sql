-- Local candidate storage uses one versioned snapshot per authenticated workspace.
create table if not exists semak_workspace_state (
  tenant_id text primary key,
  revision integer not null check (revision >= 1),
  state jsonb not null
);
