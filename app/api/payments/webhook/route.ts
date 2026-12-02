import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { db, rpc } from "@/lib/server/supabase";

export const runtime = "nodejs";

function validSignature(signature: string, requestId: string, orderId: string, secret: string) {
  const parts = Object.fromEntries(signature.split(",").map(part => part.trim().split("=", 2)));
  if (!parts.ts || !parts.v1 || !/^\d+$/.test(parts.ts)) return false;
  const manifest = `id:${orderId};request-id:${requestId};ts:${parts.ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  const actualBuffer = Buffer.from(parts.v1, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const payload = await request.json().catch(() => ({}));
  const eventType = url.searchParams.get("type") ?? payload?.type;
  if (eventType && eventType !== "order") return NextResponse.json({ received: true, ignored: true });

  const orderId = url.searchParams.get("data.id") ?? payload?.data?.id?.toString();
  if (!orderId) return NextResponse.json({ error: "Falta el ID de la order." }, { status: 400 });

  const isProduction = process.env.NODE_ENV === "production";
  const secret = isProduction ? process.env.MERCADOPAGO_WEBHOOK_SECRET : process.env.MERCADOPAGO_TEST_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook no configurado." }, { status: 503 });

  const signature = request.headers.get("x-signature") ?? "";
  const requestId = request.headers.get("x-request-id") ?? "";
  if (!requestId || !validSignature(signature, requestId, orderId, secret)) {
    return NextResponse.json({ error: "Firma invalida." }, { status: 401 });
  }

  try {
    const token = isProduction ? process.env.MERCADOPAGO_ACCESS_TOKEN : process.env.MERCADOPAGO_TEST_ACCESS_TOKEN;
    if (!token) return NextResponse.json({ error: "Webhook no configurado." }, { status: 503 });

    const response = await fetch(`https://api.mercadopago.com/v1/orders/${encodeURIComponent(orderId)}`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (!response.ok) return NextResponse.json({ error: "No se pudo validar la order." }, { status: 502 });

    const order = await response.json();
    const records = await db<Array<{ id: string; appointment_id: string; amount_clp: number }>>(
      `payments?select=id,appointment_id,amount_clp&provider_order_id=eq.${encodeURIComponent(orderId)}&limit=1`,
    );
    const record = records[0];
    const currency = order.currency ?? order.currency_id;
    const totalAmount = Number(order.total_amount);
    const totalPaid = Number(order.total_paid_amount);

    if (
      !record ||
      order.external_reference !== record.appointment_id ||
      currency !== "CLP" ||
      !Number.isInteger(totalAmount) ||
      totalAmount !== record.amount_clp ||
      (order.status === "processed" && totalPaid !== record.amount_clp)
    ) {
      return NextResponse.json({ error: "La order no coincide con la reserva." }, { status: 400 });
    }

    const providerPaymentId = order.transactions?.payments?.[0]?.id?.toString() ?? null;
    await rpc("process_verified_order", {
      p_payment_id: record.id,
      p_provider_order_id: order.id,
      p_provider_payment_id: providerPaymentId,
      p_provider_status: order.status,
      p_amount_clp: totalAmount,
      p_raw_event: { action: payload?.action ?? null, request_id: requestId, status_detail: order.status_detail ?? null },
    });

    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("payment order webhook error", error);
    return NextResponse.json({ error: "No se pudo procesar la notificacion." }, { status: 500 });
  }
}
