import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/server/admin-auth";
import type { SupabaseClient } from "@supabase/supabase-js";

const weekdayNumber = (short: string) => ({ Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[short] ?? -1);
async function loadAppointments(supabase: SupabaseClient) {
  const rows: Record<string, unknown>[] = [];
  for (let from = 0; from < 50000; from += 1000) {
    const result = await supabase.from("appointments").select("id,code,patient_id,service_id,starts_at,ends_at,status,deposit_clp,admin_note,created_at,patients(first_name,last_name,phone,email),services(name,duration_minutes),payments(id,amount_clp,status,provider,paid_at,created_at)").order("starts_at").range(from, from + 999);
    if (result.error) return { data: null, error: result.error };
    rows.push(...(result.data || []));
    if ((result.data || []).length < 1000) break;
  }
  return { data: rows, error: null };
}
function localPart(iso: string, part: "weekday" | "time") {
  const date = new Date(iso);
  if (part === "time") return new Intl.DateTimeFormat("en-GB", { timeZone: "America/Santiago", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(date);
  return new Intl.DateTimeFormat("en-US", { timeZone: "America/Santiago", weekday: "short" }).format(date);
}
function validateRange(startIso: string, duration: number, hours: {weekday:number;opens_at:string;closes_at:string;enabled:boolean}[], blocks: {starts_at:string;ends_at:string}[]) {
  const startMs = Date.parse(startIso), endMs = startMs + duration * 60_000;
  const day = weekdayNumber(localPart(startIso, "weekday"));
  const from = localPart(startIso, "time"), to = localPart(new Date(endMs).toISOString(), "time");
  if (!hours.some(h => h.enabled && h.weekday === day && h.opens_at.slice(0, 5) <= from && h.closes_at.slice(0, 5) >= to)) return { error: "El horario queda fuera de la jornada de atención." };
  if (blocks.some(b => Date.parse(b.starts_at) < endMs && Date.parse(b.ends_at) > startMs)) return { error: "El horario coincide con un bloqueo." };
  return { starts_at: new Date(startMs).toISOString(), ends_at: new Date(endMs).toISOString() };
}

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { supabase } = session;
  const [appointments, patients, payments, services, waitlist, hours, blockedSlots, settings] = await Promise.all([
    loadAppointments(supabase),
    supabase.from("patients").select("id,first_name,last_name,email,phone,created_at").order("created_at", { ascending: false }).limit(1000),
    supabase.from("payments").select("id,appointment_id,amount_clp,status,provider,paid_at,created_at").order("created_at", { ascending: false }).limit(1000),
    supabase.from("services").select("id,name,active,duration_minutes,deposit_clp,category").order("display_order"),
    supabase.from("waitlist").select("id,phone,status,preferred_days,preferred_times,created_at,patients(first_name,last_name,email),services(name)").order("created_at", { ascending: false }).limit(500),
    supabase.from("business_hours").select("id,weekday,opens_at,closes_at,enabled").order("weekday"),
    supabase.from("blocked_slots").select("id,starts_at,ends_at,reason").order("starts_at"),
    supabase.from("dentist_settings").select("slot_minutes,buffer_minutes,timezone").limit(1).maybeSingle(),
  ]);
  const error = [appointments, patients, payments, services, waitlist, hours, blockedSlots, settings].find(r => r.error)?.error;
  if (error) {
    console.error("Admin data load failed:", error.message);
    return NextResponse.json({ error: "No se pudieron cargar los datos. Verifica que aplicaste las migraciones 0001 a 0005 de Supabase." }, { status: 500 });
  }
  return NextResponse.json({ appointments: appointments.data, patients: patients.data, payments: payments.data, services: services.data, waitlist: waitlist.data, hours: hours.data, blockedSlots: blockedSlots.data, settings: settings.data, role: session.profile.role });
}

export async function POST(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const body = await request.json();
  const { supabase, user, profile } = session;
  if (body.action === "patient") {
    const values = { first_name: String(body.first_name || "").trim(), last_name: String(body.last_name || "").trim(), email: String(body.email || "").trim().toLowerCase(), phone: String(body.phone || "").trim() };
    if (!values.first_name || !values.last_name || !/^\S+@\S+\.\S+$/.test(values.email) || values.phone.length < 6) return NextResponse.json({ error: "Revisa nombre, correo y teléfono." }, { status: 400 });
    const { data, error } = await supabase.from("patients").insert(values).select().single();
    if (error) return NextResponse.json({ error: "No se pudo registrar al paciente." }, { status: 400 });
    await supabase.from("audit_logs").insert({ actor_id: user.id, actor_name: profile.full_name, action: "patient.created", entity_type: "patient", entity_id: data.id, new_values: values });
    return NextResponse.json({ patient: data }, { status: 201 });
  }
  if (body.action === "waitlist") {
    let days: unknown = body.preferred_days || [];
    if (typeof days === "string") { try { days = JSON.parse(days); } catch { days = []; } }
    if (!Array.isArray(days) || days.some(day => !Number.isInteger(day) || day < 0 || day > 6)) return NextResponse.json({ error: "Los días preferidos no son válidos." }, { status: 400 });
    const values = { patient_id: body.patient_id, service_id: body.service_id, phone: String(body.phone || "").trim(), preferred_days: days, preferred_times: Array.isArray(body.preferred_times) ? body.preferred_times : [], status: "waiting" };
    if (!values.patient_id || !values.service_id || !values.phone) return NextResponse.json({ error: "Paciente, tratamiento y teléfono son obligatorios." }, { status: 400 });
    const { data, error } = await supabase.from("waitlist").insert(values).select().single();
    if (error) return NextResponse.json({ error: "No se pudo agregar a la lista de espera." }, { status: 400 });
    await supabase.from("audit_logs").insert({ actor_id: user.id, actor_name: profile.full_name, action: "waitlist.created", entity_type: "waitlist", entity_id: data.id, new_values: values });
    return NextResponse.json({ entry: data }, { status: 201 });
  }
  if (body.action === "appointment") {
    const patientId = String(body.patient_id || ""), serviceId = String(body.service_id || ""), startsAt = String(body.starts_at || "");
    if (!patientId || !serviceId || !Number.isFinite(Date.parse(startsAt))) return NextResponse.json({ error: "Selecciona paciente, tratamiento, fecha y hora." }, { status: 400 });
    const [{ data: service }, { data: patient }, { data: hours }, { data: blocks }] = await Promise.all([
      supabase.from("services").select("duration_minutes,deposit_clp,active").eq("id", serviceId).maybeSingle(),
      supabase.from("patients").select("id").eq("id", patientId).maybeSingle(),
      supabase.from("business_hours").select("weekday,opens_at,closes_at,enabled"),
      supabase.from("blocked_slots").select("starts_at,ends_at"),
    ]);
    if (!service?.active || !patient) return NextResponse.json({ error: "El paciente o tratamiento no está disponible." }, { status: 400 });
    const range = validateRange(startsAt, service.duration_minutes, hours || [], blocks || []);
    if ("error" in range) return NextResponse.json({ error: range.error }, { status: 409 });
    const values = { patient_id: patientId, service_id: serviceId, starts_at: range.starts_at, ends_at: range.ends_at, deposit_clp: service.deposit_clp, status: "confirmed", timezone: "America/Santiago", admin_note: String(body.admin_note || "").slice(0, 2000) };
    const { data, error } = await supabase.from("appointments").insert(values).select("id,code").single();
    if (error) return NextResponse.json({ error: error.code === "23P01" ? "Ese horario ya está ocupado por otra cita." : "No se pudo crear la cita." }, { status: error.code === "23P01" ? 409 : 400 });
    await supabase.from("audit_logs").insert({ actor_id: user.id, actor_name: profile.full_name, action: "appointment.created_manual", entity_type: "appointment", entity_id: data.id, new_values: values });
    return NextResponse.json({ appointment: data }, { status: 201 });
  }
  return NextResponse.json({ error: "Acción no admitida" }, { status: 400 });
}

export async function PATCH(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const body = await request.json();
  const { supabase, user, profile } = session;
  if (body.entity === "appointment") {
    const allowed = ["pending_payment", "confirmed", "cancelled", "attended", "no_show", "expired", "completed"];
    if (!body.id || (body.status && !allowed.includes(body.status))) return NextResponse.json({ error: "Datos de cita no válidos." }, { status: 400 });
    const { data: old, error: readError } = await supabase.from("appointments").select("*").eq("id", body.id).maybeSingle();
    if (readError || !old) return NextResponse.json({ error: "No se encontró la cita." }, { status: 404 });
    const values: Record<string, unknown> = { updated_at: new Date().toISOString() };
    if (body.status) values.status = body.status;
    if (body.admin_note !== undefined) values.admin_note = String(body.admin_note).slice(0, 2000);
    if (body.starts_at || body.service_id || body.patient_id) {
      const startsAt = String(body.starts_at || old.starts_at), serviceId = String(body.service_id || old.service_id), patientId = String(body.patient_id || old.patient_id);
      if (!Number.isFinite(Date.parse(startsAt))) return NextResponse.json({ error: "Fecha u hora no válida." }, { status: 400 });
      const [{ data: service }, { data: patient }, { data: hours }, { data: blocks }] = await Promise.all([
        supabase.from("services").select("duration_minutes,deposit_clp,active").eq("id", serviceId).maybeSingle(),
        supabase.from("patients").select("id").eq("id", patientId).maybeSingle(),
        supabase.from("business_hours").select("weekday,opens_at,closes_at,enabled"),
        supabase.from("blocked_slots").select("starts_at,ends_at"),
      ]);
      if (!service || !patient) return NextResponse.json({ error: "El paciente o tratamiento ya no está disponible." }, { status: 400 });
      const range = validateRange(startsAt, service.duration_minutes, hours || [], blocks || []);
      if ("error" in range) return NextResponse.json({ error: range.error }, { status: 409 });
      values.starts_at = range.starts_at; values.ends_at = range.ends_at; values.service_id = serviceId; values.patient_id = patientId;
      if (body.service_id) values.deposit_clp = service.deposit_clp;
    }
    const { error } = await supabase.from("appointments").update(values).eq("id", body.id);
    if (error) return NextResponse.json({ error: error.code === "23P01" ? "Ese horario ya está ocupado por otra cita." : "No se pudo actualizar la cita." }, { status: error.code === "23P01" ? 409 : 400 });
    await supabase.from("audit_logs").insert({ actor_id: user.id, actor_name: profile.full_name, action: body.status ? `appointment.${body.status}` : "appointment.updated", entity_type: "appointment", entity_id: body.id, old_values: old, new_values: values });
    return NextResponse.json({ ok: true });
  }
  const allowed = ["waiting", "contacted", "interested", "rescheduled", "finished"];
  if (!body.id || !allowed.includes(body.status)) return NextResponse.json({ error: "Estado no válido" }, { status: 400 });
  const { data: old } = await supabase.from("waitlist").select("status").eq("id", body.id).maybeSingle();
  const { error } = await supabase.from("waitlist").update({ status: body.status, updated_at: new Date().toISOString() }).eq("id", body.id);
  if (error) return NextResponse.json({ error: "No se pudo actualizar la solicitud." }, { status: 400 });
  await supabase.from("audit_logs").insert({ actor_id: user.id, actor_name: profile.full_name, action: "waitlist.status_changed", entity_type: "waitlist", entity_id: body.id, old_values: old, new_values: { status: body.status } });
  return NextResponse.json({ ok: true });
}
