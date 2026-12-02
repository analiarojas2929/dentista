# Javier Dentista

Sitio de consulta y agenda dental para Chile. La disponibilidad consulta Supabase y la integración de reservas y pagos con Mercado Pago Checkout Pro Orders está en preparación. Las reservas reales requieren aplicar todas las migraciones, configurar credenciales y webhook, y publicar la app con una URL HTTPS.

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
- **Reserva:** selector de servicios, fecha y horarios desde Supabase; la API crea una retención atómica y prepara una order de Mercado Pago.
- **Datos iniciales configurables:** migración SQL de servicios y esquema de negocio en `supabase/migrations/0001_initial_schema.sql`.
- **Pendiente antes de producción:** aplicar la migración Orders, credenciales y webhook de prueba, despliegue HTTPS, autenticación y rutas `/admin`, emails, políticas finales, pruebas end-to-end y contenido real.

## Supabase

1. Crea un proyecto Supabase y copia URL y anon key en `.env.local`.
2. Ejecuta la migración en SQL Editor o con Supabase CLI: `supabase db push`.
3. Crea el usuario administrador en Authentication y después inserta su fila en `profiles` con el mismo UUID. La fila admin se administra por un operador confiable; no habilites auto-registro público.
4. No uses `SUPABASE_SERVICE_ROLE_KEY` en componentes cliente. Las llamadas públicas de disponibilidad y reserva deben ir por rutas servidor, validar entrada, aplicar límites de solicitudes y usar una transacción/función SQL para reservar intervalos sin carrera.
5. Ajusta horarios semanales, bloqueos y políticas desde administración al implementar ese panel.

RLS está activado en todas las tablas. Servicios activos pueden leerse públicamente; los registros de pacientes, pagos y agenda están limitados a perfiles autenticados con rol admin. El servidor debe validar permisos y nunca confiar en abonos o duraciones aportados por el navegador.

## Mercado Pago Chile

1. Configura una aplicación de Mercado Pago para Chile con Checkout Pro y Orders API. Guarda el access token solo como secreto de servidor.
2. La ruta servidor crea una order idempotente desde el abono almacenado en `services.deposit_clp` y persiste el estado `pending`.
3. Configura el webhook para el evento `Order (Mercado Pago)` en una URL HTTPS pública. Verifica la firma y consulta la order a la API de Mercado Pago antes de confirmar una cita.
4. Cambia `payments.status` y confirma la cita únicamente para pago verificado como aprobado. El retorno del navegador nunca confirma una cita. Administra eventos pendientes, rechazados, cancelados, reembolsos y reintentos.
5. No recolectes ni almacenes datos de tarjetas.

Las rutas de servidor implementadas son `POST /api/bookings`, `GET /api/availability` y `POST /api/payments/webhook`. La disponibilidad lee horarios desde Supabase; el pago se valida desde el webhook firmado y el navegador nunca confirma una cita por su cuenta. Sin credenciales configuradas, el checkout se detiene.

Para habilitarlo, configura `NEXT_PUBLIC_SUPABASE_URL`, `SUPABASE_SECRET_KEY`, `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` y `NEXT_PUBLIC_APP_URL` en `.env.local` y en el proveedor de despliegue. Ejecuta las migraciones `0002_prepaid_bookings.sql` y `0003_mercadopago_orders.sql`. Configura `business_hours` y una fila de `dentist_settings`; sin horarios activos, la API no ofrece horas. La URL de la app y del webhook deben ser públicas y usar HTTPS para recibir notificaciones.

El abono y duración se copian a la cita al crear la retención; futuras ediciones de `services` no cambian cobros existentes. La retención vence a los 10 minutos. Un pago que se apruebe después de expirar no confirma automáticamente la cita y requiere revisión manual.

**Pendiente antes de producción:** autenticación y panel administrativo para administrar servicios/políticas y consultar pagos, rate limiting persistente, notificaciones por correo, página de estado de pago con consulta segura, y pruebas end-to-end en sandbox. Hasta implementar esos controles no publicar con claves reales. Verifica la configuración de firma y eventos contra la documentación oficial actual de Mercado Pago.

## Despliegue

La app es compatible con un despliegue Next.js en Vercel. Configura variables de entorno del entorno objetivo, `NEXT_PUBLIC_APP_URL`, el proyecto Supabase y el webhook HTTPS antes de publicar. El sitio contiene una insignia persistente de demo hasta completar un flujo real y eliminar la simulación de disponibilidad.

## Pendientes de producto

Confirmar con Javier: foto, biografía, formación y especialidades; contacto, dirección, horarios reales; valores finales de abono y su política de descuento; reglas de cancelación y bloques de agenda. No se han inventado esos datos. Los datos demo de servicios son editables y no contienen pacientes ficticios.

## Mercado Pago: separar prueba y producción

- Desarrollo utiliza exclusivamente `MERCADOPAGO_TEST_ACCESS_TOKEN` y `MERCADOPAGO_TEST_WEBHOOK_SECRET`.
- El despliegue de producción utiliza `MERCADOPAGO_ACCESS_TOKEN`, `MERCADOPAGO_WEBHOOK_SECRET` y `MERCADOPAGO_ENV=production`.
- La URL pública (`NEXT_PUBLIC_APP_URL`) debe ser HTTPS para que Mercado Pago llegue al webhook. En desarrollo local usa un túnel HTTPS temporal y configura esa URL también en la aplicación de Mercado Pago.
- Los Access Tokens de prueba pueden compartir prefijo con los productivos según la aplicación; no se identifican con seguridad por prefijo. Se separan por variables y por entorno de ejecución.
