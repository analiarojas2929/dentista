-- Staff can read the configuration needed to operate the shared appointment calendar.
-- Writes to business hours, blocks and clinic settings remain admin-only.
drop policy if exists "staff reads hours" on public.business_hours;
create policy "staff reads hours" on public.business_hours
  for select to authenticated
  using (exists(select 1 from public.profiles where id = auth.uid() and role in ('admin','assistant')));

drop policy if exists "staff reads blocks" on public.blocked_slots;
create policy "staff reads blocks" on public.blocked_slots
  for select to authenticated
  using (exists(select 1 from public.profiles where id = auth.uid() and role in ('admin','assistant')));

drop policy if exists "staff reads settings" on public.dentist_settings;
create policy "staff reads settings" on public.dentist_settings
  for select to authenticated
  using (exists(select 1 from public.profiles where id = auth.uid() and role in ('admin','assistant')));

-- Apply the configured buffer to every active reservation write, including admin edits.
create or replace function public.prevent_appointment_overlap()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare buffer_minutes integer;
begin
  if new.status in ('pending_payment','confirmed') and (new.status='confirmed' or new.hold_expires_at > now()) then
    perform pg_advisory_xact_lock(hashtext('javier_dentista_appointments')::bigint);
    select coalesce((select buffer_minutes from public.dentist_settings order by created_at limit 1),0)
      into buffer_minutes;
    if exists (
      select 1 from public.appointments a
      where a.id is distinct from new.id
        and a.status in ('pending_payment','confirmed')
        and (a.status='confirmed' or a.hold_expires_at > now())
        and tstzrange(a.starts_at-make_interval(mins=>buffer_minutes),a.ends_at+make_interval(mins=>buffer_minutes),'[)')
            && tstzrange(new.starts_at,new.ends_at,'[)')
    ) then raise exception 'appointment slot unavailable' using errcode='23P01'; end if;
  end if;
  return new;
end $$;
