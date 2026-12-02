-- Javier Dentista initial schema. Apply in a new Supabase project.
create extension if not exists btree_gist;
create type public.appointment_status as enum ('pending_payment','confirmed','cancelled','attended','no_show','expired');
create type public.payment_status as enum ('pending','approved','rejected','refunded','cancelled');

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null,
  role text not null default 'admin' check (role in ('admin')),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.dentist_settings (
  id uuid primary key default gen_random_uuid(), clinic_name text not null default 'Javier Dentista', professional_name text not null default 'Javier',
  email text, phone text, whatsapp text, address text, timezone text not null default 'America/Santiago',
  booking_policy text, cancellation_policy text, buffer_minutes integer not null default 0 check (buffer_minutes between 0 and 180),
  slot_minutes integer not null default 30 check (slot_minutes between 5 and 240), show_prices boolean not null default false,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.services (
  id uuid primary key default gen_random_uuid(), slug text unique not null, name text not null, description text not null default '', category text,
  duration_minutes integer not null check (duration_minutes between 5 and 720), deposit_clp integer not null check (deposit_clp >= 0),
  price_clp integer check (price_clp is null or price_clp >= 0), deposit_deductible boolean not null default true,
  active boolean not null default true, display_order integer not null default 0,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create table public.patients (
  id uuid primary key default gen_random_uuid(), first_name text not null, last_name text not null,
  email text not null, phone text not null, created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index patients_email_idx on public.patients (lower(email));
create table public.appointments (
  id uuid primary key default gen_random_uuid(), code text unique not null default upper(substr(encode(gen_random_bytes(8),'hex'),1,10)),
  patient_id uuid not null references public.patients(id), service_id uuid not null references public.services(id),
  starts_at timestamptz not null, ends_at timestamptz not null, status public.appointment_status not null default 'pending_payment',
  deposit_clp integer not null check (deposit_clp >= 0), timezone text not null default 'America/Santiago',
  hold_expires_at timestamptz, admin_note text, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  check (ends_at > starts_at)
);
-- Serialize reservation writes and reject overlaps. This works on standard Supabase Postgres
-- without requiring an exclusion constraint parser/extension in the SQL editor.
create or replace function public.prevent_appointment_overlap()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
  if new.status in ('pending_payment','confirmed') and (new.status='confirmed' or new.hold_expires_at > now()) then
    perform pg_advisory_xact_lock(hashtext('javier_dentista_appointments')::bigint);
    if exists (
      select 1 from public.appointments a
      where a.id is distinct from new.id
        and a.status in ('pending_payment','confirmed')
        and (a.status='confirmed' or a.hold_expires_at > now())
        and tstzrange(a.starts_at,a.ends_at,'[)') && tstzrange(new.starts_at,new.ends_at,'[)')
    ) then raise exception 'appointment slot unavailable' using errcode='23P01'; end if;
  end if;
  return new;
end $$;
create trigger appointments_prevent_overlap before insert or update of starts_at,ends_at,status,hold_expires_at
on public.appointments for each row execute function public.prevent_appointment_overlap();
create index appointments_start_idx on public.appointments (starts_at) where status in ('pending_payment','confirmed');
create table public.payments (
  id uuid primary key default gen_random_uuid(), appointment_id uuid not null references public.appointments(id),
  provider text not null default 'mercadopago', provider_payment_id text unique, idempotency_key text unique not null,
  amount_clp integer not null check (amount_clp >= 0), status public.payment_status not null default 'pending',
  checkout_url text, provider_status text, approved_at timestamptz, raw_event jsonb,
  created_at timestamptz not null default now(), updated_at timestamptz not null default now()
);
create index payments_appointment_idx on public.payments (appointment_id);
create table public.business_hours (
  id uuid primary key default gen_random_uuid(), weekday smallint not null check (weekday between 0 and 6),
  opens_at time not null, closes_at time not null, enabled boolean not null default true, check (closes_at > opens_at), unique (weekday, opens_at)
);
create table public.blocked_slots (
  id uuid primary key default gen_random_uuid(), starts_at timestamptz not null, ends_at timestamptz not null,
  reason text, check (ends_at > starts_at), created_at timestamptz not null default now()
);
create index blocked_slots_range_idx on public.blocked_slots using gist (tstzrange(starts_at, ends_at, '[)'));
create table public.notifications (
  id uuid primary key default gen_random_uuid(), appointment_id uuid references public.appointments(id),
  channel text not null check (channel in ('email','whatsapp')), recipient text not null, template text not null,
  status text not null default 'pending' check (status in ('pending','sent','failed')), provider_id text, error text,
  created_at timestamptz not null default now(), sent_at timestamptz
);

alter table public.profiles enable row level security;
alter table public.dentist_settings enable row level security;
alter table public.services enable row level security;
alter table public.patients enable row level security;
alter table public.appointments enable row level security;
alter table public.payments enable row level security;
alter table public.business_hours enable row level security;
alter table public.blocked_slots enable row level security;
alter table public.notifications enable row level security;
-- Only signed-in admin profile owners may access private business and patient data.
create policy "admin reads own profile" on public.profiles for select to authenticated using (id = auth.uid());
create policy "admin reads settings" on public.dentist_settings for select to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin updates settings" on public.dentist_settings for update to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "public reads active services" on public.services for select to anon, authenticated using (active);
create policy "admin manages services" on public.services for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin manages patients" on public.patients for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin manages appointments" on public.appointments for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin manages payments" on public.payments for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin reads hours" on public.business_hours for select to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin manages hours" on public.business_hours for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin manages blocks" on public.blocked_slots for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));
create policy "admin manages notifications" on public.notifications for all to authenticated using (exists(select 1 from public.profiles where id=auth.uid() and role='admin')) with check (exists(select 1 from public.profiles where id=auth.uid() and role='admin'));

-- Seed services remain editable data; first deposit values are defaults within the requested ranges.
insert into public.services (slug,name,description,duration_minutes,deposit_clp,display_order) values
('evaluacion-dental','Evaluación dental','Primera evaluación dental.',30,5000,1),
('carilla-directa','Carilla directa','Duración por diente.',60,15000,2),
('carillas-multiples','Carillas múltiples','Sesión de carillas múltiples.',105,25000,3),
('cirugia-dental','Cirugía dental','Atención quirúrgica dental.',75,20000,4),
('control-ortodoncia','Control de ortodoncia','Control periódico.',30,5000,5);
