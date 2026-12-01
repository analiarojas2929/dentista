import { createHmac, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { db, rpc } from "@/lib/server/supabase";

export const runtime = "nodejs";

function validSignature(signature: string, requestId: string, paymentId: string, secret: string) {
  const parts = Object.fromEntries(signature.split(",").map(part => part.trim().split("=", 2)));
  if (!parts.ts || !parts.v1 || !/^\d+$/.test(parts.ts)) return false;
  const manifest = `id:${paymentId};request-id:${requestId};ts:${parts.ts};`;
  const expected = createHmac("sha256", secret).update(manifest).digest("hex");
  const actualBuffer = Buffer.from(parts.v1, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");
  return actualBuffer.length === expectedBuffer.length && timingSafeEqual(actualBuffer, expectedBuffer);
}

export async function POST(request: Request) {
  const url = new URL(request.url);
  const payload = await request.json().catch(() => ({}));
  const paymentId = url.searchParams.get("data.id") ?? payload?.data?.id?.toString();
  const secret = process.env.MERCADOPAGO_WEBHOOK_SECRET;
  const signature = request.headers.get("x-signature") ?? "";
  const requestId = request.headers.get("x-request-id") ?? "";
  if (!paymentId || !secret || !requestId || !validSignature(signature, requestId, paymentId, secret)) return NextResponse.json({ error: "Firma inválida" }, { status: 401 });

  try {
    const token = process.env.MERCADOPAGO_ACCESS_TOKEN;
    if (!token) return NextResponse.json({ error: "Webhook no configurado" }, { status: 503 });
    const response = await fetch(`https://api.mercadopago.com/v1/payments/${encodeURIComponent(paymentId)}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" });
    if (!response.ok) return NextResponse.json({ error: "No se pudo validar el pago" }, { status: 502 });
    const payment = await response.json();
    const records = await db<Array<{ id: string; appointment_id: string; amount_clp: number; status: string }>>(`payments?select=id,appointment_id,amount_clp,status&provider_preference_id=eq.${encodeURIComponent(payment.preference_id)}&limit=1`);
    const record = records[0];
    if (!record || payment.external_reference !== record.appointment_id || payment.currency_id !== "CLP" || Math.round(payment.transaction_amount) !== record.amount_clp) return NextResponse.json({ error: "El pago no coincide con la reserva" }, { status: 400 });
    await rpc("process_verified_payment", { p_payment_id: record.id, p_provider_payment_id: payment.id.toString(), p_provider_status: payment.status, p_amount_clp: Math.round(payment.transaction_amount), p_raw_event: { action: payload?.action ?? null, request_id: requestId } });
    return NextResponse.json({ received: true });
  } catch (error) {
    console.error("payment webhook error", error);
    return NextResponse.json({ error: "No se pudo procesar la notificación" }, { status: 500 });
  }
}
