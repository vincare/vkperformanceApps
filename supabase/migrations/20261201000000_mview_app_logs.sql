create table if not exists public."MView_AppLogs" (
    snapshot_id text primary key check (snapshot_id ~ '^[0-9a-f]{64}$'),
    received_at timestamptz not null default now(),
    app_version text not null,
    entry_count integer not null check (entry_count > 0),
    log_text text not null check (octet_length(log_text) <= 786432)
);

alter table public."MView_AppLogs" enable row level security;
revoke all on table public."MView_AppLogs" from public, anon, authenticated;
grant select, insert on table public."MView_AppLogs" to service_role;

create index if not exists mview_app_logs_received_at_idx
    on public."MView_AppLogs" (received_at desc);
