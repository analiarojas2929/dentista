import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { rpc } from "@/lib/server/supabase";

export const runtime = "nodejs";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL;
    if (!token || !appUrl) return NextResponse.json({ error: "El pago online todavía no está configurado. No se creó ninguna reserva; vuelve a intentarlo más adelante o contacta a la consulta." }, { status: 503 });
    const body = await request.json();
    const { serviceSlug, startsAt, firstName, lastName, email, phone, acceptedPolicy } = body ?? {};
    if (typeof serviceSlug !== "string" || typeof startsAt !== "string" || !firstName?.trim() || !lastName?.trim() || !emailPattern.test(email ?? "") || !phone?.trim() || acceptedPolicy !== true) {
      return NextResponse.json({ error: "Revisa tus datos y acepta las políticas para continuar." }, { status: 400 });
    }
    const startDate = new Date(startsAt);
    if (!Number.isFinite(startDate.getTime()) || startDate.getTime() < Date.now() + 60_000) return NextResponse.json({ error: "Ese horario ya no está disponible." }, { status: 409 });

    const holdRows = await rpc<Array<{ appointment_id: string; appointment_code: string; deposit_clp: number; expires_at: string }>>("create_appointment_hold", {
      p_service_slug: serviceSlug, p_starts_at: startDate.toISOString(), p_first_name: firstName.trim(), p_last_name: lastName.trim(), p_email: email.trim().toLowerCase(), p_phone: phone.trim(), p_hold_minutes: 10,
    });
    const hold = holdRows[0];
    if (!hold) throw new Error("No se pudo retener el horario.");
    const preferenceIdempotency = randomUUID();
    const paymentRows = await rpc<Array<{ payment_id: string }>>("create_pending_payment", {
      p_appointment_id: hold.appointment_id, p_idempotency_key: preferenceIdempotency,
    });
    const payment = paymentRows[0];
    if (!payment) throw new Error("No se pudo preparar el pago.");

    const prefResponse = await fetch("https://api.mercadopago.com/checkout/preferences", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", "X-Idempotency-Key": preferenceIdempotency },
      body: JSON.stringify({
        items: [{ id: hold.appointment_id, title: `Abono de reserva · ${serviceSlug}`, quantity: 1, currency_id: "CLP", unit_price: hold.deposit_clp }],
        external_reference: hold.appointment_id,
        notification_url: `${appUrl.replace(/\/$/, "")}/api/payments/webhook`,
        back_urls: { success: `${appUrl}/pago/resultado?status=success`, pending: `${appUrl}/pago/resultado?status=pending`, failure: `${appUrl}/pago/resultado?status=failure` },
        auto_return: "approved", expires: true, expiration_date_to: hold.expires_at,
        metadata: { appointment_id: hold.appointment_id, payment_id: payment.payment_id },
      }),
    });
    const preference = await prefResponse.json();
    if (!prefResponse.ok || !preference.init_point) throw new Error("Mercado Pago no pudo crear el checkout.");
    await rpc("set_payment_checkout", { p_payment_id: payment.payment_id, p_checkout_url: preference.init_point, p_provider_preference_id: preference.id });
    return NextResponse.json({ checkoutUrl: preference.init_point, appointmentCode: hold.appointment_code, expiresAt: hold.expires_at });
  } catch (error) {
    console.error("booking checkout error", error);
    return NextResponse.json({ error: error instanceof Error && error.message.includes("no está configurado") ? "El servicio de reservas aún no está configurado." : "No pudimos iniciar el pago. Revisa la disponibilidad e inténtalo nuevamente." }, { status: 503 });
  }
}
