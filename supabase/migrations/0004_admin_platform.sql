-- Administrative modules: patient records, waitlist, notification templates and immutable audit trail.
alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check check (role in ('admin','assistant'));

create table if not exists public.waitlist (
  id uuid primary key default gen_random_uuid(), patient_id uuid not null references public.patients(id) on delete cascade,
  service_id uuid not null references public.services(id), preferred_days smallint[] not null default '{}',
  preferred_times text[] not null default '{}', phone text not null, status text not null default 'waiting'
    check (status in ('waiting','contacted','interested','rescheduled','finished')),
  notes text not null default '', created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index if not exists waitlist_status_service_idx on public.waitlist(status, service_id, created_at);
create table if not exists public.notification_templates (
  id uuid primary key default gen_random_uuid(), kind text unique not null, body text not null, updated_at timestamptz not null default now()
);
insert into public.notification_templates(kind,body) values
('confirmation','Hola, [nombre]. Tu hora de atención dental ha sido confirmada.\n\nTratamiento: [tratamiento]\nFecha: [fecha]\nHora: [hora]\n\nTe esperamos.'),
('reminder','Hola, [nombre]. Te recordamos que tienes una atención dental agendada para mañana.\n\nFecha: [fecha]\nHora: [hora]\n\nSi necesitas realizar algún cambio, comunícate con nosotros.')
on conflict(kind) do nothing;
create table if not exists public.audit_logs (
  id bigint generated always as identity primary key, actor_id uuid references auth.users(id) on delete set null,
  actor_name text not null, action text not null, entity_type text not null, entity_id text,
  old_values jsonb, new_values jsonb, created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on public.audit_logs(created_at desc);
alter table public.waitlist enable row level security;
alter table public.notification_templates enable row level security;
alter table public.audit_logs enable row level security;
create policy "staff manage waitlist" on public.waitlist for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant'))) with check (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant')));
create policy "admin manages templates" on public.notification_templates for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin reads audit" on public.audit_logs for select to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "staff append audit" on public.audit_logs for insert to authenticated with check (actor_id=auth.uid() and exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant')));
drop policy if exists "admin manages patients" on public.patients;
create policy "staff manages patients" on public.patients for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant'))) with check (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant')));
drop policy if exists "admin manages appointments" on public.appointments;
create policy "staff manages appointments" on public.appointments for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant'))) with check (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant')));
drop policy if exists "admin manages payments" on public.payments;
create policy "staff reads payments" on public.payments for select to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role in ('admin','assistant')));
create policy "admin manages payments" on public.payments for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
revoke update, delete, truncate on public.audit_logs from authenticated, anon;
