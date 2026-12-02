import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { rpc } from "@/lib/server/supabase";

export const runtime = "nodejs";
const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(request: Request) {
  try {
    const isProduction = process.env.NODE_ENV === "production";
    const token = isProduction ? process.env.MERCADOPAGO_ACCESS_TOKEN : process.env.MERCADOPAGO_TEST_ACCESS_TOKEN;
    const appUrl = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
    if (!token || !appUrl) return NextResponse.json({ error: isProduction ? "El pago online todavía no está configurado. No se creó ninguna reserva; vuelve a intentarlo más adelante o contacta a la consulta." : "Configura las credenciales de prueba y la URL pública de la aplicación. No se creó ninguna reserva." }, { status: 503 });
    const body = await request.json();
    const { serviceSlug, startsAt, firstName, lastName, email, phone, acceptedPolicy } = body ?? {};
    if (
      typeof serviceSlug !== "string" ||
      typeof startsAt !== "string" ||
      !firstName?.trim() ||
      !lastName?.trim() ||
      !emailPattern.test(email ?? "") ||
      !phone?.trim() ||
      acceptedPolicy !== true
    ) {
      return NextResponse.json({ error: "Revisa tus datos y acepta las politicas para continuar." }, { status: 400 });
    }

    const startDate = new Date(startsAt);
    if (!Number.isFinite(startDate.getTime()) || startDate.getTime() < Date.now() + 60_000) {
      return NextResponse.json({ error: "Ese horario ya no esta disponible." }, { status: 409 });
    }

    const holdRows = await rpc<Array<{ appointment_id: string; appointment_code: string; deposit_clp: number; expires_at: string }>>(
      "create_appointment_hold",
      {
        p_service_slug: serviceSlug,
        p_starts_at: startDate.toISOString(),
        p_first_name: firstName.trim(),
        p_last_name: lastName.trim(),
        p_email: email.trim().toLowerCase(),
        p_phone: phone.trim(),
        p_hold_minutes: 10,
      },
    );
    const hold = holdRows[0];
    if (!hold) throw new Error("No se pudo retener el horario.");

    const idempotencyKey = randomUUID();
    const paymentRows = await rpc<Array<{ payment_id: string }>>("create_pending_payment", {
      p_appointment_id: hold.appointment_id,
      p_idempotency_key: idempotencyKey,
    });
    const payment = paymentRows[0];
    if (!payment) throw new Error("No se pudo preparar el pago.");

    const resultUrl = `${appUrl}/pago/resultado`;
    const orderResponse = await fetch("https://api.mercadopago.com/v1/orders", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
        "X-Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({
        type: "online",
        processing_mode: "manual",
        capture_mode: "automatic_async",
        total_amount: String(hold.deposit_clp),
        expiration_time: "PT10M",
        external_reference: hold.appointment_id,
        description: `Abono de reserva - ${serviceSlug}`,
        payer: { email: email.trim().toLowerCase() },
        items: [{ title: `Abono de reserva - ${serviceSlug}`, unit_price: String(hold.deposit_clp), quantity: 1 }],
        config: {
          online: {
            success_url: `${resultUrl}?status=success`,
            pending_url: `${resultUrl}?status=pending`,
            failure_url: `${resultUrl}?status=failure`,
            auto_return: "approved",
          },
        },
      }),
      cache: "no-store",
    });
    const order = await orderResponse.json().catch(() => ({}));
    if (!orderResponse.ok || !order.id || !order.checkout_url) {
      console.error("Mercado Pago order creation failed", orderResponse.status, order);
      throw new Error("Mercado Pago no pudo crear la orden de pago.");
    }
    await rpc("set_payment_order", {
      p_payment_id: payment.payment_id,
      p_checkout_url: order.checkout_url,
      p_provider_order_id: order.id,
    });
    return NextResponse.json({ checkoutUrl: order.checkout_url, appointmentCode: hold.appointment_code, expiresAt: hold.expires_at });
  } catch (error) {
    console.error("booking checkout error", error);
    return NextResponse.json({ error: error instanceof Error && error.message.includes("no está configurado") ? "El servicio de reservas aún no está configurado." : "No pudimos iniciar el pago. Revisa la disponibilidad e inténtalo nuevamente." }, { status: 503 });
  }
}
