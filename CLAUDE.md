# Estación Mascotera

Sistema interno de gestión del petshop (stock, compras a mayoristas, ventas, clientes, consignaciones,
gastos, reportes, logística y marketing). Lo usan los socios (Daniel y Pablo). Especificación original en
`Especificacion_Estacion_Mascotera.md`.

## Stack
- Next.js 16 (App Router) + React 19 + Tailwind 4
- Prisma 6 con Postgres en Neon (us-east-1). El `.env.example` todavía habla de CockroachDB, pero eso quedó viejo.
- NextAuth v5 (credenciales email + contraseña, `RolUsuario`)
- Vercel Blob (imágenes de Marketing), Recharts, Leaflet (mapas), jsPDF / xlsx (exportar)

## Estructura
- **App** (`src/app/(app)`): un módulo por carpeta (ventas, clientes, proveedores, inventario, consignaciones,
  gastos, reportes, estadisticas, tablero-control, logistica, marketing, cashflow, dashboard-2, usuarios, admin…).
  Menú en `src/components/nav.tsx`.
- **Módulos y permisos**: lista en `src/lib/modulos.ts` (`MODULOS`, grupos Marketing y Mayorista);
  `src/lib/permissions.ts` (`requireModulo`, `requireAdmin`, `requireAuth`, `requireEdicion`…).
  Un módulo nuevo: agregarlo al enum `ModuloApp`, a `MODULOS` y protegerlo con `requireModulo`.
- **Login** (`src/app/login`), auth en `src/auth.ts` / `src/auth.config.ts` / `src/middleware.ts`.
- **Seguimiento público** (`src/app/seguimiento`) para el reparto.
- **APIs** (`src/app/api`): `cron/*` (crons de Vercel en `vercel.json`, header `Authorization: Bearer $CRON_SECRET`),
  `telegram/webhook`, `tiendanube`, `hym` (servicio de scraping HYM que corre en la PC de Daniel).
- Lógica de negocio en `src/lib` (ventas, compras, stock, mayoristas, reminders, tiendanube, telegram…).
- `scripts/`: scripts sueltos de migración/arreglo de datos (`npx.cmd tsx scripts/<archivo>.ts`). Tocan la base
  real: leerlos antes de correrlos.
- Modelos en `prisma/schema.prisma`.

## Repo y flujo de trabajo
- **Desarrollo en conjunto con Daniel** (dueño del repo). Repo: `danielbere1973/estacion-mascotera`
  (Pablo es colaborador con permiso de escritura), rama principal `master`. **El repo es público.**
- En el historial se ve que se trabaja con ramas `feature/<algo>` mergeadas por PR. No pushear a `master`
  ni crear ramas/PRs sin preguntarle antes a Pablo cómo lo coordinan con Daniel (ramas, PRs, quién deploya).
- Deploy en Vercel: el proyecto que vale es `estacionmascotera` (equipo `estacionmascotera`), compartido entre
  Daniel y Pablo. El proyecto `estacion-mascotera` de la cuenta personal de Daniel (`danielbere1973s-projects`)
  no se usa: si su check falla en un PR ("Account is blocked"), se puede ignorar.
  URL pública según `.env.example`: `https://sistema-em.vercel.app`.

## Desarrollo local (Windows)
- `dev.bat` levanta la app en http://localhost:3010 (usa `NODE_OPTIONS=--use-system-ca`). Está excluido de git
  en `.git/info/exclude`. También está `.claude/launch.json` con el mismo puerto.
- Puertos de las otras apps: Prestamos 3011, DemuLeloir 3020.
- El `.env` local tiene `DATABASE_URL`, `AUTH_SECRET`, `TIENDANUBE_CLIENT_ID` / `TIENDANUBE_CLIENT_SECRET` y
  `CRON_SECRET`. **La `DATABASE_URL` local apunta a la base con los datos reales**: cuidado con `db:push`, `db:seed`
  y los `scripts/`.
- Variables que usa el código (no se sube; plantilla en `.env.example`): `DATABASE_URL`, `AUTH_SECRET`, `BLOB_READ_WRITE_TOKEN`,
  `NEXT_PUBLIC_APP_URL`, `CRON_SECRET`, `TELEGRAM_*`, `HYM_*` (`HYM_SCRAPER_URL`, `HYM_SCRAPER_SECRET`,
  `HYM_CALLBACK_TOKEN`, `HYM_SYNC_TOKEN`), `RESEND_API_KEY`, `TIENDANUBE_CLIENT_ID` / `TIENDANUBE_CLIENT_SECRET`.
- PowerShell tiene bloqueada la ejecución de scripts: usar `npm.cmd` / `npx.cmd`.
- Si cambia `prisma/schema.prisma`: `npm.cmd run db:push` (actualiza la base con los datos reales).
- Si `prisma generate` falla con "EPERM ... query_engine", es porque la app local tiene el archivo tomado:
  frenarla, generar y volver a levantarla.

## Convenciones
- Textos de la interfaz y comentarios en español (Argentina).
- Responsive: se usa en el celular durante los repartos y en la compu para lo administrativo.
  Alto de pantalla con `dvh`. Probar a 375px de ancho.
- Acciones que no se deshacen piden confirmación (`src/components/confirm-button.tsx`).
- Antes de commitear: `npx.cmd tsc --noEmit` y `npx.cmd eslint src`.
