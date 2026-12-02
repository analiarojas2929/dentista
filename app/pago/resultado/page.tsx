import Link from "next/link";
import { CheckCircle2, Clock3, XCircle } from "lucide-react";

type Props = { searchParams: Promise<{ status?: string }> };

export default async function PaymentResult({ searchParams }: Props) {
  const { status } = await searchParams;
  const rejected = status === "failure";
  const pending = status === "pending";
  const Icon = rejected ? XCircle : pending ? Clock3 : CheckCircle2;
  const title = rejected ? "El pago no se completó" : pending ? "Pago pendiente de validación" : "Estamos validando tu pago";
  const message = rejected
    ? "No recibimos una aprobación del pago. Si el horario sigue disponible, puedes volver a iniciar la reserva."
    : "La vuelta desde Mercado Pago no confirma la reserva. Confirmaremos tu hora cuando el servidor valide el pago con Mercado Pago.";

  return <main className="container" style={{ minHeight: "70vh", display: "grid", placeItems: "center", paddingTop: 48, paddingBottom: 48 }}>
    <section className="contact-panel" style={{ maxWidth: 560, width: "100%", textAlign: "center" }}>
      <div className="confirm-icon"><Icon size={26}/></div>
      <span className="eyebrow">Pago de reserva</span>
      <h1 className="section-title" style={{ fontSize: 38 }}>{title}</h1>
      <p className="section-copy" style={{ margin: "0 auto 24px", fontSize: 14 }}>{message}</p>
      {!rejected && <p className="demo-alert">No cierres ni vuelvas a pagar si el estado sigue pendiente. La hora no queda confirmada hasta validar la notificación del pago.</p>}
      <Link className="button" href="/">Volver al sitio</Link>
    </section>
  </main>;
}
