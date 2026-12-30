"use client";

import Image from "next/image";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { signOut } from "next-auth/react";
import { useEffect, useState } from "react";
import type { ModuloApp } from "@prisma/client";
import { MODULOS } from "@/lib/modulos";

// soloAdmin: el link se ve solo con rol ADMIN (además del módulo, si tiene).
// sub: subsección del link de arriba (va con sangría, ej. Scrapper › Exclusiones).
type Link_ = {
  href: string;
  label: string;
  icon: string;
  exact?: boolean;
  modulo?: ModuloApp;
  soloAdmin?: boolean;
  sub?: boolean;
};

// Logística se muestra como grupo desplegable (Seguimiento en vivo, Costos/KM y Cálculo distancia/$).
// Dashboard 2 y Cashflow van entre Dashboard y Ventas y no son módulos habilitables:
// los ven solo los administradores.
const linksSoloAdminTrasDashboard: Link_[] = [
  { href: "/dashboard-2", label: "Dashboard 2", icon: "📊", soloAdmin: true },
  { href: "/cashflow", label: "Cashflow", icon: "💰", soloAdmin: true },
];
// Scrapper (con sus subsecciones Genera Informe, Analisis Informes y Exclusiones) va debajo de
// Inventario; solo lo ven los administradores. /scrapper redirige a Genera Informe.
const linksSoloAdminTrasInventario: Link_[] = [
  { href: "/scrapper", label: "Scrapper", icon: "🕷️", exact: true, soloAdmin: true },
  { href: "/scrapper/genera-informe", label: "Genera Informe", icon: "📄", soloAdmin: true, sub: true },
  { href: "/scrapper/analisis-informes", label: "Analisis Informes", icon: "🔎", soloAdmin: true, sub: true },
  { href: "/scrapper/exclusiones", label: "Exclusiones", icon: "🚫", soloAdmin: true, sub: true },
];
const links: Link_[] = MODULOS.filter((m) => !m.grupo && m.modulo !== "LOGISTICA").flatMap(
  ({ href, label, icon, modulo }): Link_[] => [
    { href, label, icon, modulo },
    ...(modulo === "DASHBOARD" ? linksSoloAdminTrasDashboard : []),
    ...(modulo === "INVENTARIO" ? linksSoloAdminTrasInventario : []),
  ]
);

const logisticaLinks: Link_[] = [
  { href: "/logistica", label: "Seguimiento en vivo", icon: "📍", exact: true, modulo: "LOGISTICA" },
  { href: "/logistica/costos-km", label: "Costos/KM", icon: "💲", modulo: "LOGISTICA" },
  { href: "/logistica/calculo-distancia", label: "Cálculo distancia/$", icon: "🧮", modulo: "LOGISTICA" },
];

const marketingLinks: Link_[] = [
  { href: "/marketing", label: "Campañas de mail", icon: "✉️", exact: true, modulo: "MARKETING" },
  { href: "/marketing/reminders", label: "Reminders", icon: "⏰", modulo: "REMINDERS" },
];

const mayoristaLinks: Link_[] = [
  { href: "/inventario/mayoristas-tipo", label: "Tipo mayorista", icon: "🏷️", modulo: "MAYORISTA_TIPO" },
  { href: "/inventario/mayoristas-margenes", label: "Márgenes mayoristas", icon: "➗", modulo: "MAYORISTA_MARGENES" },
  { href: "/inventario/mayoristas-catalogo", label: "Catálogo mayorista", icon: "📖", modulo: "MAYORISTA_CATALOGO" },
  { href: "/inventario/mayoristas-carritos", label: "Carritos", icon: "🧾", soloAdmin: true },
];

const linksRestringido: Link_[] = [
  { href: "/", label: "Dashboard", icon: "🏠", modulo: "DASHBOARD" },
  { href: "/ventas", label: "Ventas", icon: "🛒", modulo: "VENTAS" },
  { href: "/inventario/compras", label: "Compras", icon: "📦", modulo: "INVENTARIO" },
  { href: "/consignaciones", label: "Consignaciones", icon: "🤝", modulo: "CONSIGNACIONES" },
  { href: "/logistica", label: "Logística", icon: "🚚", modulo: "LOGISTICA" },
];

// Usuarios, Actividad, Medios de pago y Precios HYM dependen solo del rol ADMIN;
// Categorías está dentro de Inventario, así que además pide ese módulo.
const adminLinks: Link_[] = [
  { href: "/usuarios", label: "Usuarios", icon: "👤" },
  { href: "/actividad", label: "Actividad", icon: "📋" },
  { href: "/admin/medios-pago", label: "Medios de pago", icon: "💳" },
  { href: "/inventario/tipos", label: "Categorías", icon: "🏷️", modulo: "INVENTARIO" },
  { href: "/mayoristas-hym", label: "Precios HYM", icon: "💲" },
];

function NavLink({
  href,
  label,
  icon,
  exact,
  sub,
  onNavigate,
}: {
  href: string;
  label: string;
  icon: string;
  exact?: boolean;
  modulo?: ModuloApp;
  sub?: boolean;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const active = href === "/" || exact ? pathname === href : pathname.startsWith(href);

  return (
    <Link
      href={href}
      onClick={onNavigate}
      className={`flex items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${sub ? "ml-4" : ""} ${
        active
          ? "bg-blue-600 text-white"
          : "text-gray-600 hover:bg-gray-100 hover:text-gray-900"
      }`}
    >
      <span className="text-base leading-none">{icon}</span>
      {label}
    </Link>
  );
}

export function Sidebar({
  isAdmin,
  isRestringido,
  modulos,
  onNavigate,
}: {
  isAdmin: boolean;
  isRestringido: boolean;
  modulos: ModuloApp[];
  onNavigate?: () => void;
}) {
  // Solo las secciones habilitadas para el usuario.
  const permitido = (l: Link_) => (!l.modulo || modulos.includes(l.modulo)) && (!l.soloAdmin || isAdmin);
  const visibleMarketing = marketingLinks.filter(permitido);
  const visibleLogistica = logisticaLinks.filter(permitido);
  const visibleMayorista = mayoristaLinks.filter(permitido);
  const visibleAdmin = adminLinks.filter(permitido);
  const pathname = usePathname();
  const [adminOpen, setAdminOpen] = useState(
    adminLinks.some((l) => pathname.startsWith(l.href))
  );
  const [marketingOpen, setMarketingOpen] = useState(pathname.startsWith("/marketing"));
  const [logisticaOpen, setLogisticaOpen] = useState(pathname.startsWith("/logistica"));
  const [mayoristaOpen, setMayoristaOpen] = useState(
    mayoristaLinks.some((l) => pathname.startsWith(l.href))
  );
  const visibleLinks = (isRestringido ? linksRestringido : links).filter(permitido);

  return (
    <aside className="flex h-full w-60 flex-col border-r border-gray-200 bg-white">
      {/* Logo / nombre */}
      <div className="flex items-center gap-3 border-b border-gray-100 px-4 py-4">
        <Image
          src="/logo.png"
          alt="Estación Mascotera"
          width={36}
          height={36}
          className="rounded-full shrink-0"
        />
        <div className="min-w-0">
          <p className="text-xs font-semibold text-blue-600 uppercase tracking-wide leading-none">CRM</p>
          <p className="truncate text-sm font-bold text-gray-900 leading-tight mt-0.5">Estación Mascotera</p>
        </div>
      </div>

      {/* Links principales */}
      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1">
        {visibleLinks.map((link) => (
          <NavLink key={link.href} {...link} onNavigate={onNavigate} />
        ))}

        {!isRestringido && visibleLogistica.length > 0 && (
          <div>
            <button
              onClick={() => setLogisticaOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            >
              <span className="flex items-center gap-3">
                <span className="text-base leading-none">🚚</span>
                Logística
              </span>
              <svg
                className={`h-3 w-3 transition-transform ${logisticaOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {logisticaOpen && (
              <div className="mt-1 space-y-1 pl-4">
                {visibleLogistica.map((link) => (
                  <NavLink key={link.href} {...link} onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
        )}

        {!isRestringido && visibleMarketing.length > 0 && (
          <div>
            <button
              onClick={() => setMarketingOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            >
              <span className="flex items-center gap-3">
                <span className="text-base leading-none">📣</span>
                Marketing
              </span>
              <svg
                className={`h-3 w-3 transition-transform ${marketingOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {marketingOpen && (
              <div className="mt-1 space-y-1 pl-4">
                {visibleMarketing.map((link) => (
                  <NavLink key={link.href} {...link} onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
        )}

        {!isRestringido && visibleMayorista.length > 0 && (
          <div>
            <button
              onClick={() => setMayoristaOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-sm font-medium text-gray-600 hover:bg-gray-100 hover:text-gray-900"
            >
              <span className="flex items-center gap-3">
                <span className="text-base leading-none">🏪</span>
                Mayorista
              </span>
              <svg
                className={`h-3 w-3 transition-transform ${mayoristaOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {mayoristaOpen && (
              <div className="mt-1 space-y-1 pl-4">
                {visibleMayorista.map((link) => (
                  <NavLink key={link.href} {...link} onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
        )}

        {isAdmin && (
          <div className="pt-3">
            <button
              onClick={() => setAdminOpen((o) => !o)}
              className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-xs font-semibold uppercase tracking-wide text-gray-400 hover:text-gray-600"
            >
              Admin
              <svg
                className={`h-3 w-3 transition-transform ${adminOpen ? "rotate-180" : ""}`}
                fill="none"
                stroke="currentColor"
                viewBox="0 0 24 24"
              >
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </button>
            {adminOpen && (
              <div className="mt-1 space-y-1">
                {visibleAdmin.map((link) => (
                  <NavLink key={link.href} {...link} onNavigate={onNavigate} />
                ))}
              </div>
            )}
          </div>
        )}
      </nav>
    </aside>
  );
}

export function TopBar({
  userName,
  onToggleSidebar,
}: {
  userName: string;
  onToggleSidebar?: () => void;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center justify-between border-b border-gray-200 bg-white px-4 sm:px-6">
      <div className="flex min-w-0 items-center gap-2">
        <button
          type="button"
          onClick={onToggleSidebar}
          aria-label="Abrir menú"
          className="-ml-2 rounded-md p-2 text-gray-500 hover:bg-gray-100 md:hidden"
        >
          <svg className="h-6 w-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" />
          </svg>
        </button>
        {/* En mobile el sidebar está oculto: logo y nombre van en la barra superior. */}
        <Link href="/" className="flex min-w-0 items-center gap-2 md:hidden">
          <Image src="/logo.png" alt="" width={28} height={28} className="shrink-0 rounded-full" />
          <span className="truncate text-sm font-bold text-gray-900">Estación Mascotera</span>
        </Link>
      </div>
      <div className="flex shrink-0 items-center gap-2 sm:gap-4">
        <span className="hidden text-sm text-gray-500 sm:inline">{userName}</span>
        <button
          onClick={() => signOut({ callbackUrl: "/login" })}
          className="rounded-md px-3 py-1.5 text-sm text-gray-500 hover:bg-gray-100 hover:text-gray-800"
        >
          Salir
        </button>
      </div>
    </header>
  );
}

// Shell con estado del drawer del sidebar en mobile: en desktop (md+) el
// sidebar queda fijo como antes; por debajo de md arranca oculto y se
// muestra/oculta con el botón hamburguesa del TopBar, como un panel
// superpuesto con backdrop.
export function AppShell({
  isAdmin,
  isRestringido,
  modulos,
  userName,
  children,
}: {
  isAdmin: boolean;
  isRestringido: boolean;
  modulos: ModuloApp[];
  userName: string;
  children: React.ReactNode;
}) {
  const [sidebarOpen, setSidebarOpen] = useState(false);

  // Con el menú abierto en mobile, Escape lo cierra.
  useEffect(() => {
    if (!sidebarOpen) return;
    const cerrar = (e: KeyboardEvent) => e.key === "Escape" && setSidebarOpen(false);
    window.addEventListener("keydown", cerrar);
    return () => window.removeEventListener("keydown", cerrar);
  }, [sidebarOpen]);

  // h-dvh: alto real de la pantalla en el celular (h-screen queda tapado por la barra del navegador).
  return (
    <div className="flex h-dvh overflow-hidden">
      {sidebarOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/40 md:hidden"
          onClick={() => setSidebarOpen(false)}
          aria-hidden="true"
        />
      )}

      <div
        className={`fixed inset-y-0 left-0 z-50 w-60 transition-transform duration-200 ease-in-out md:static md:z-auto md:translate-x-0 ${
          sidebarOpen ? "translate-x-0" : "-translate-x-full"
        }`}
      >
        <Sidebar isAdmin={isAdmin} isRestringido={isRestringido} modulos={modulos} onNavigate={() => setSidebarOpen(false)} />
      </div>

      <div className="flex flex-1 flex-col overflow-hidden">
        <TopBar userName={userName} onToggleSidebar={() => setSidebarOpen((o) => !o)} />
        <main className="flex-1 overflow-y-auto px-4 py-6 sm:px-6">{children}</main>
      </div>
    </div>
  );
}

// Mantener Nav export para compatibilidad con cualquier import existente
export function Nav({
  userName,
  isAdmin,
  isRestringido,
  modulos,
}: {
  userName: string;
  isAdmin: boolean;
  isRestringido: boolean;
  modulos: ModuloApp[];
}) {
  return (
    <>
      <Sidebar isAdmin={isAdmin} isRestringido={isRestringido} modulos={modulos} />
      <TopBar userName={userName} />
    </>
  );
}
