import { NextResponse } from "next/server";
import { getAdminSession } from "@/lib/server/admin-auth";

export async function GET() {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const { supabase } = session;
  const [appointments, patients, payments, services, waitlist] = await Promise.all([
    supabase.from("appointments").select("id,code,starts_at,ends_at,status,deposit_clp,patients(first_name,last_name,phone,email),services(name,duration_minutes)").order("starts_at", { ascending: true }).limit(1000),
    supabase.from("patients").select("id,first_name,last_name,email,phone,created_at").order("created_at", { ascending: false }).limit(1000),
    supabase.from("payments").select("id,appointment_id,amount_clp,status,provider,paid_at,created_at").order("created_at", { ascending: false }).limit(1000),
    supabase.from("services").select("id,name,active,duration_minutes,deposit_clp,category").order("display_order"),
    supabase.from("waitlist").select("id,phone,status,preferred_days,preferred_times,created_at,patients(first_name,last_name,email),services(name)").order("created_at", { ascending: false }).limit(500),
  ]);
  const error = [appointments, patients, payments, services, waitlist].find(result => result.error)?.error;
  if (error) {
    console.error("Admin data load failed:", error.message);
    return NextResponse.json({ error: "No se pudieron cargar los datos. Verifica que aplicaste las migraciones 0001 a 0004 de Supabase." }, { status: 500 });
  }
  return NextResponse.json({ appointments: appointments.data, patients: patients.data, payments: payments.data, services: services.data, waitlist: waitlist.data, role: session.profile.role });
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
  return NextResponse.json({ error: "Acción no admitida" }, { status: 400 });
}

export async function PATCH(request: Request) {
  const session = await getAdminSession();
  if (!session) return NextResponse.json({ error: "No autorizado" }, { status: 401 });
  const body = await request.json();
  const allowed = ["waiting", "contacted", "interested", "rescheduled", "finished"];
  if (!body.id || !allowed.includes(body.status)) return NextResponse.json({ error: "Estado no válido" }, { status: 400 });
  const { data: old } = await session.supabase.from("waitlist").select("status").eq("id", body.id).maybeSingle();
  const { error } = await session.supabase.from("waitlist").update({ status: body.status, updated_at: new Date().toISOString() }).eq("id", body.id);
  if (error) return NextResponse.json({ error: "No se pudo actualizar la solicitud." }, { status: 400 });
  await session.supabase.from("audit_logs").insert({ actor_id: session.user.id, actor_name: session.profile.full_name, action: "waitlist.status_changed", entity_type: "waitlist", entity_id: body.id, old_values: old, new_values: { status: body.status } });
  return NextResponse.json({ ok: true });
}
