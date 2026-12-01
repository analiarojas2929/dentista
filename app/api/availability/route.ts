import { NextResponse } from "next/server";
import { hasSupabaseConfig, rpc } from "@/lib/server/supabase";
export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const serviceSlug = params.get("service");
  const date = params.get("date");
  if (!serviceSlug || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return NextResponse.json({ error: "Servicio o fecha inválidos." }, { status: 400 });
  if (!hasSupabaseConfig()) return NextResponse.json({ error: "La agenda online aún no está configurada. Intenta más adelante o contacta a la consulta." }, { status: 503 });
  try {
    const rows = await rpc<Array<{ starts_at: string }>>("list_available_slots", { p_service_slug: serviceSlug, p_local_date: date });
    return NextResponse.json({ slots: rows.map(row => row.starts_at) }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("availability query failed", error instanceof Error ? error.message : "unknown error");
    return NextResponse.json({ error: "La agenda todavía no está configurada." }, { status: 503 });
  }
}
