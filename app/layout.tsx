import type { Metadata } from "next";
import "./globals.css";
export const metadata: Metadata = { title: "Javier Dentista | Atención dental cercana y profesional", description: "Conoce los tratamientos dentales y agenda tu atención de forma simple. Consulta dental de Javier.", openGraph: { title: "Javier Dentista", description: "Tu sonrisa merece atención profesional.", type: "website" }, robots: { index: true, follow: true } };
export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) { return <html lang="es-CL"><body>{children}</body></html>; }
