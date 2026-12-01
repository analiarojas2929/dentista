# Javier Dentista

Sitio de consulta y agenda dental para Chile. Este repositorio parte desde un directorio vacío y actualmente entrega una experiencia pública responsive con un flujo de solicitud **demostrativo**. No existe aún un backend operativo: el selector de horarios es una vista demo, no crea reservas y no inicia ni aprueba pagos. La confirmación real requiere completar Supabase y Mercado Pago en servidor.

## Requisitos y ejecución

- Node.js 20.9 o superior

```bash
npm install
Copy-Item .env.example .env.local
npm run dev
```

Abre `http://localhost:3000`. `npm run build` compila la aplicación y `npm run lint` ejecuta ESLint.

## Estado de implementación

- **Sitio público:** portada, tratamientos, presentación con datos pendientes, pasos de reserva, contacto sin datos inventados, metadata, sitemap y robots.
- **Demo de reserva:** servicio, fecha, horarios ilustrativos, datos mínimos, política y resumen. No se guarda ni bloquea una hora.
- **Datos iniciales configurables:** migración SQL de servicios y esquema de negocio en `supabase/migrations/0001_initial_schema.sql`.
- **Pendiente antes de producción:** autenticación y rutas `/admin`, consulta de disponibilidad en servidor, creación atómica de reservas, integración MP y webhook verificado, emails, políticas completas, pruebas de seguridad, contenido real y despliegue.

## Supabase

1. Crea un proyecto Supabase y copia URL y anon key en `.env.local`.
2. Ejecuta la migración en SQL Editor o con Supabase CLI: `supabase db push`.
3. Crea el usuario administrador en Authentication y después inserta su fila en `profiles` con el mismo UUID. La fila admin se administra por un operador confiable; no habilites auto-registro público.
4. No uses `SUPABASE_SERVICE_ROLE_KEY` en componentes cliente. Las llamadas públicas de disponibilidad y reserva deben ir por rutas servidor, validar entrada, aplicar límites de solicitudes y usar una transacción/función SQL para reservar intervalos sin carrera.
5. Ajusta horarios semanales, bloqueos y políticas desde administración al implementar ese panel.

RLS está activado en todas las tablas. Servicios activos pueden leerse públicamente; los registros de pacientes, pagos y agenda están limitados a perfiles autenticados con rol admin. El servidor debe validar permisos y nunca confiar en abonos o duraciones aportados por el navegador.

## Mercado Pago Chile

1. Configura una aplicación de Mercado Pago para Chile y almacena el access token solo como secreto de servidor.
2. Crea preferencia/orden desde una ruta servidor calculando el monto desde `services.deposit_clp`; genera clave idempotente por intento y persiste el estado `pending`.
3. Configura una URL pública de webhook. Verifica la firma según la documentación oficial vigente de Mercado Pago antes de procesar el evento; luego consulta el pago a la API del proveedor y valida estado, monto, moneda, referencia e idempotencia.
4. Cambia `payments.status` y confirma la cita únicamente para pago verificado como aprobado. El retorno del navegador nunca confirma una cita. Administra eventos pendientes, rechazados, cancelados, reembolsos y reintentos.
5. No recolectes ni almacenes datos de tarjetas.

Las rutas de servidor implementadas son `POST /api/bookings`, `GET /api/availability` y `POST /api/payments/webhook`. El pago se consulta directamente a Mercado Pago desde el webhook firmado; el navegador nunca confirma una hora. Sin credenciales configuradas, el checkout se detiene sin crear una reserva.

Para habilitarlo, configura `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` y `NEXT_PUBLIC_APP_URL` en `.env.local` (local) y en el proveedor de despliegue. Ejecuta también `0002_prepaid_bookings.sql`. Configura `business_hours` y una fila de `dentist_settings`; sin horario definido, la API no ofrece horas. El `MERCADOPAGO_WEBHOOK_SECRET` debe ser la clave secreta de firma de Webhooks que entrega el panel de Mercado Pago.

El abono y duración se copian a la cita al crear la retención; futuras ediciones de `services` no cambian cobros existentes. La retención vence a los 10 minutos. Un pago que se apruebe después de expirar no confirma automáticamente la cita y requiere revisión manual.

**Pendiente antes de producción:** autenticación y panel administrativo para administrar servicios/políticas y consultar pagos, rate limiting persistente, notificaciones por correo, página de estado de pago con consulta segura, y pruebas end-to-end en sandbox. Hasta implementar esos controles no publicar con claves reales. Verifica la configuración de firma y eventos contra la documentación oficial actual de Mercado Pago.

## Despliegue

La app es compatible con un despliegue Next.js en Vercel. Configura variables de entorno del entorno objetivo, `NEXT_PUBLIC_APP_URL`, el proyecto Supabase y el webhook HTTPS antes de publicar. El sitio contiene una insignia persistente de demo hasta completar un flujo real y eliminar la simulación de disponibilidad.

## Pendientes de producto

Confirmar con Javier: foto, biografía, formación y especialidades; contacto, dirección, horarios reales; valores finales de abono y su política de descuento; reglas de cancelación y bloques de agenda. No se han inventado esos datos. Los datos demo de servicios son editables y no contienen pacientes ficticios.
