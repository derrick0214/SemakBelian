-- Small key-value settings the server keeps between starts, such as when the public demo workspace was last reset.
create table app_state (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
