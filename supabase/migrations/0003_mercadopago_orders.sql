-- Mercado Pago Checkout Pro Orders API.
alter table public.payments add column if not exists provider_order_id text unique;

create or replace function public.set_payment_order(
  p_payment_id uuid,
  p_checkout_url text,
  p_provider_order_id text
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.payments
  set checkout_url = p_checkout_url,
      provider_order_id = p_provider_order_id,
      updated_at = now()
  where id = p_payment_id and status = 'pending';
  if not found then raise exception 'payment no longer pending'; end if;
end $$;

create or replace function public.process_verified_order(
  p_payment_id uuid,
  p_provider_order_id text,
  p_provider_payment_id text,
  p_provider_status text,
  p_amount_clp integer,
  p_raw_event jsonb
) returns void
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  p public.payments%rowtype;
  a public.appointments%rowtype;
  mapped public.payment_status;
begin
  select * into p from public.payments where id = p_payment_id for update;
  if not found or p.provider_order_id is distinct from p_provider_order_id then
    raise exception 'order does not match payment';
  end if;
  if p.amount_clp <> p_amount_clp then raise exception 'amount mismatch'; end if;

  mapped := case p_provider_status
    when 'processed' then 'approved'::public.payment_status
    when 'failed' then 'rejected'::public.payment_status
    when 'canceled' then 'cancelled'::public.payment_status
    when 'refunded' then 'refunded'::public.payment_status
    else 'pending'::public.payment_status
  end;

  if p.provider_status = p_provider_status and p.status = mapped then return; end if;

  update public.payments
  set provider_payment_id = coalesce(p_provider_payment_id, provider_payment_id),
      provider_status = p_provider_status,
      status = mapped,
      raw_event = p_raw_event,
      approved_at = case when mapped = 'approved' then coalesce(approved_at, now()) else approved_at end,
      paid_at = case when mapped = 'approved' then coalesce(paid_at, now()) else paid_at end,
      updated_at = now()
  where id = p.id;

  select * into a from public.appointments where id = p.appointment_id for update;
  if mapped = 'approved' then
    if a.status <> 'pending_payment' or a.hold_expires_at <= now() then
      raise exception 'appointment hold expired; manual review required';
    end if;
    update public.appointments set status = 'confirmed', hold_expires_at = null, updated_at = now()
    where id = a.id;
  elsif mapped in ('rejected', 'cancelled') and a.status = 'pending_payment' then
    update public.appointments set status = 'expired', updated_at = now() where id = a.id;
  end if;
end $$;

revoke all on function public.set_payment_order(uuid, text, text) from public, anon, authenticated;
revoke all on function public.process_verified_order(uuid, text, text, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.set_payment_order(uuid, text, text) to service_role;
grant execute on function public.process_verified_order(uuid, text, text, text, integer, jsonb) to service_role;
