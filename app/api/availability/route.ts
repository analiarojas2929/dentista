import { NextResponse } from "next/server";
import { services } from "@/lib/services";
import { rpc } from "@/lib/server/supabase";

export const runtime = "nodejs";

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  const serviceSlug = params.get("service");
  const date = params.get("date");
  const parsedDate = date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? new Date(`${date}T00:00:00.000Z`) : null;
  const validDate = parsedDate && !Number.isNaN(parsedDate.getTime()) && parsedDate.toISOString().slice(0, 10) === date;

  if (!serviceSlug || !services.some(service => service.slug === serviceSlug) || !validDate) {
    return NextResponse.json({ error: "Servicio o fecha inválidos." }, { status: 400 });
  }

  try {
    const rows = await rpc<Array<{ starts_at: string }>>("list_available_slots", {
      p_service_slug: serviceSlug,
      p_local_date: date,
    });
    const slots = rows.map(row => row.starts_at);
    return NextResponse.json({ slots }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    console.error("availability lookup failed", error);
    return NextResponse.json(
      { error: "No pudimos consultar la agenda. Inténtalo nuevamente más tarde." },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
