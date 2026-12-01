-- Atomic 10-minute appointment holds and payment transitions. All RPCs are server-only.
alter table public.payments add column if not exists provider_preference_id text unique;
alter table public.payments add column if not exists paid_at timestamptz;
alter table public.appointments add column if not exists policy_snapshot text;
alter table public.appointments add column if not exists policy_accepted_at timestamptz;
alter type public.appointment_status add value if not exists 'completed';

create or replace function public.list_available_slots(p_service_slug text,p_local_date date)
returns table(starts_at timestamptz) language sql stable security definer set search_path=public,pg_temp as $$
 with config as (
   select coalesce((select slot_minutes from public.dentist_settings order by created_at limit 1),30) slot_minutes,
          coalesce((select buffer_minutes from public.dentist_settings order by created_at limit 1),0) buffer_minutes
 ), svc as (select duration_minutes from public.services where slug=p_service_slug and active), windows as (
   select (p_local_date + h.opens_at) at time zone 'America/Santiago' as opening,
          (p_local_date + h.closes_at) at time zone 'America/Santiago' as closing,
          svc.duration_minutes, config.slot_minutes,config.buffer_minutes
   from public.business_hours h cross join svc cross join config
   where h.enabled and h.weekday=extract(dow from p_local_date)::int
 )
 select slots.starts_at from windows
 cross join lateral generate_series(windows.opening,windows.closing-make_interval(mins=>windows.duration_minutes),make_interval(mins=>windows.slot_minutes)) slots(starts_at)
 where slots.starts_at > now()
   and not exists(select 1 from public.appointments a where a.status in ('pending_payment','confirmed') and (a.status='confirmed' or a.hold_expires_at>now())
      and tstzrange(a.starts_at-make_interval(mins=>windows.buffer_minutes),a.ends_at+make_interval(mins=>windows.buffer_minutes),'[)') && tstzrange(slots.starts_at,slots.starts_at+make_interval(mins=>windows.duration_minutes),'[)'))
   and not exists(select 1 from public.blocked_slots b where tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(slots.starts_at,slots.starts_at+make_interval(mins=>windows.duration_minutes),'[)'))
 order by slots.starts_at
$$;
revoke all on function public.list_available_slots(text,date) from public,anon,authenticated;
grant execute on function public.list_available_slots(text,date) to service_role;

create or replace function public.create_appointment_hold(
  p_service_slug text, p_starts_at timestamptz, p_first_name text, p_last_name text, p_email text, p_phone text, p_hold_minutes integer default 10
) returns table(appointment_id uuid, appointment_code text, deposit_clp integer, expires_at timestamptz)
language plpgsql security definer set search_path = public, pg_temp as $$
declare s public.services%rowtype; patient uuid; appt public.appointments%rowtype; policy text;
begin
  if p_hold_minutes < 1 or p_hold_minutes > 15 then raise exception 'invalid hold duration'; end if;
  if p_starts_at <= now() then raise exception 'appointment must be in the future'; end if;
  update public.appointments set status='expired', updated_at=now()
   where status='pending_payment' and hold_expires_at <= now();
  select * into s from public.services where slug=p_service_slug and active for share;
  if not found then raise exception 'service unavailable'; end if;
  if exists(select 1 from public.blocked_slots b where tstzrange(b.starts_at,b.ends_at,'[)') && tstzrange(p_starts_at,p_starts_at + make_interval(mins=>s.duration_minutes),'[)')) then raise exception 'slot unavailable'; end if;
  if not exists(select 1 from public.business_hours h where h.enabled and h.weekday=extract(dow from p_starts_at at time zone 'America/Santiago')::int
      and (p_starts_at at time zone 'America/Santiago')::time >= h.opens_at
      and ((p_starts_at + make_interval(mins=>s.duration_minutes)) at time zone 'America/Santiago')::time <= h.closes_at) then raise exception 'outside business hours'; end if;
  insert into public.patients(first_name,last_name,email,phone) values(p_first_name,p_last_name,p_email,p_phone) returning id into patient;
  select cancellation_policy into policy from public.dentist_settings order by created_at limit 1;
  insert into public.appointments(patient_id,service_id,starts_at,ends_at,deposit_clp,hold_expires_at,policy_snapshot,policy_accepted_at)
   values(patient,s.id,p_starts_at,p_starts_at + make_interval(mins=>s.duration_minutes),s.deposit_clp,now()+make_interval(mins=>p_hold_minutes),coalesce(policy,'En caso de no asistir a su cita, el abono de reserva no será reembolsable.'),now())
   returning * into appt;
  return query select appt.id,appt.code,appt.deposit_clp,appt.hold_expires_at;
end $$;

create or replace function public.create_pending_payment(p_appointment_id uuid,p_idempotency_key text)
returns table(payment_id uuid) language plpgsql security definer set search_path=public,pg_temp as $$
declare a public.appointments%rowtype; p public.payments%rowtype;
begin
 select * into a from public.appointments where id=p_appointment_id for update;
 if not found or a.status <> 'pending_payment' or a.hold_expires_at <= now() then raise exception 'hold expired'; end if;
 insert into public.payments(appointment_id,idempotency_key,amount_clp,status)
 values(a.id,p_idempotency_key,a.deposit_clp,'pending') returning * into p;
 return query select p.id;
end $$;

create or replace function public.set_payment_checkout(p_payment_id uuid,p_checkout_url text,p_provider_preference_id text)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
begin
 update public.payments set checkout_url=p_checkout_url,provider_preference_id=p_provider_preference_id,updated_at=now()
 where id=p_payment_id and status='pending';
 if not found then raise exception 'payment no longer pending'; end if;
end $$;

create or replace function public.process_verified_payment(p_payment_id uuid,p_provider_payment_id text,p_provider_status text,p_amount_clp integer,p_raw_event jsonb)
returns void language plpgsql security definer set search_path=public,pg_temp as $$
declare p public.payments%rowtype; a public.appointments%rowtype; mapped public.payment_status;
begin
 select * into p from public.payments where id=p_payment_id for update;
 if not found then raise exception 'payment not found'; end if;
 if p.provider_payment_id=p_provider_payment_id and p.status in ('approved','rejected','cancelled','refunded') then return; end if;
 if p.amount_clp<>p_amount_clp then raise exception 'amount mismatch'; end if;
 mapped := case p_provider_status when 'approved' then 'approved'::public.payment_status when 'rejected' then 'rejected'::public.payment_status when 'cancelled' then 'cancelled'::public.payment_status when 'refunded' then 'refunded'::public.payment_status else 'pending'::public.payment_status end;
 update public.payments set provider_payment_id=p_provider_payment_id,provider_status=p_provider_status,status=mapped,raw_event=p_raw_event,approved_at=case when mapped='approved' then now() else approved_at end,paid_at=case when mapped='approved' then now() else paid_at end,updated_at=now() where id=p.id;
 select * into a from public.appointments where id=p.appointment_id for update;
 if mapped='approved' then
   if a.status<>'pending_payment' or a.hold_expires_at<=now() then raise exception 'appointment hold expired; manual review required'; end if;
   update public.appointments set status='confirmed',hold_expires_at=null,updated_at=now() where id=a.id;
 elsif mapped in ('rejected','cancelled') and a.status='pending_payment' then
   update public.appointments set status='expired',updated_at=now() where id=a.id;
 end if;
end $$;

revoke all on function public.create_appointment_hold(text,timestamptz,text,text,text,text,integer) from public,anon,authenticated;
revoke all on function public.create_pending_payment(uuid,text) from public,anon,authenticated;
revoke all on function public.set_payment_checkout(uuid,text,text) from public,anon,authenticated;
revoke all on function public.process_verified_payment(uuid,text,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.create_appointment_hold(text,timestamptz,text,text,text,text,integer) to service_role;
grant execute on function public.create_pending_payment(uuid,text) to service_role;
grant execute on function public.set_payment_checkout(uuid,text,text) to service_role;
grant execute on function public.process_verified_payment(uuid,text,text,integer,jsonb) to service_role;
