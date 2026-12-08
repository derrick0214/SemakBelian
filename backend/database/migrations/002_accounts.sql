-- Personal accounts and roles.
-- * users: one row per person, signed in with email and password (scrypt hash). Email is unique across workspaces.
-- * memberships: the person's role in a workspace. branch_manager is limited to branch_codes; admin and finance see all branches.
-- * user_sessions: signed-in sessions; only a SHA-256 digest of the session token is stored.
-- * The workspace token from SEMAK_TENANTS keeps working as the owner's sign-in, so a new workspace can create its first accounts.
-- * Names stay as text on the records they sign (reviewed_by, changed_by); the user id is added beside them when a person signed.

create table users (
  user_id uuid primary key default gen_random_uuid(),
  email text not null,
  display_name text not null,
  password_hash text not null,
  created_at timestamptz not null default now(),
  disabled_at timestamptz
);
create unique index users_email on users (lower(email));

delete from memberships;
alter table memberships drop constraint memberships_role_check;
alter table memberships add constraint memberships_role_check check (role in ('admin', 'finance', 'branch_manager'));
alter table memberships add column branch_codes text[] not null default '{}';
alter table memberships add column created_at timestamptz not null default now();
alter table memberships add constraint memberships_user foreign key (user_id) references users(user_id) on delete cascade;
create unique index memberships_one_workspace on memberships (user_id);

create table user_sessions (
  session_digest text primary key,
  user_id uuid not null references users(user_id) on delete cascade,
  org_id uuid not null references organizations(org_id),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index user_sessions_user on user_sessions (user_id);

alter table reconciliations add column created_by_user_id uuid references users(user_id);
alter table finance_reviews add column reviewed_by_user_id uuid references users(user_id);
