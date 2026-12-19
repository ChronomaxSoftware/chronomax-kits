"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import LogoutButton from "./LogoutButton";
import SinoAlertas from "./SinoAlertas";

const LINKS = [
  { href: "/", label: "Convocações" },
  { href: "/subir-base", label: "Subir base" },
  { href: "/importar", label: "Importar evento" },
  { href: "/tecnicos", label: "Técnicos" },
  { href: "/equipamentos", label: "Inventário" },
  { href: "/rastreio", label: "📍 Rastreio" },
  { href: "/produtos", label: "Produtos (catálogo)" },
  { href: "/bases", label: "Bases" },
  { href: "/previsao", label: "Previsão de estoque" },
  { href: "/alugados", label: "Alugados" },
  { href: "/staff", label: "Controle de Staff" },
  { href: "/telao", label: "Telão" },
  { href: "/envios", label: "Envios" },
  { href: "/treinamento", label: "Treinamento" },
  { href: "/config", label: "Configurações" },
];

/** Perfis "Só Telão" / "Só Envios": só a aba dele (a troca de senha fica dentro da própria aba). */
const LINKS_RESTRITO: Record<string, { href: string; label: string }[]> = {
  telao: [{ href: "/telao", label: "Telão" }],
  envios: [{ href: "/envios", label: "Envios" }],
};

/** Logo oficial + nome. `compacta` = versão da barra de topo do mobile. */
function Marca({ compacta = false }: { compacta?: boolean }) {
  return (
    <div className="flex items-center gap-2.5 leading-tight">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src="/logo-chronomax.jpg"
        alt=""
        className={`${compacta ? "h-7 w-7" : "h-9 w-9"} rounded-lg shrink-0`}
      />
      <div>
        <div className={`${compacta ? "text-base" : "text-lg"} font-bold text-white`}>ChronoMax</div>
        <div className="text-xs text-slate-400">Gestão de Kits</div>
      </div>
    </div>
  );
}

export default function Sidebar({ name, username, role }: { name: string; username: string; role?: string }) {
  const restrito = !!role && role in LINKS_RESTRITO;
  const links = restrito ? LINKS_RESTRITO[role!] : LINKS;
  const [aberto, setAberto] = useState(false);
  const pathname = usePathname();

  function ativo(href: string) {
    return href === "/" ? pathname === "/" : pathname.startsWith(href);
  }

  const nav = (
    <nav className="flex-1 space-y-1 overflow-y-auto">
      {links.map((l) => (
        <Link
          key={l.href}
          href={l.href}
          onClick={() => setAberto(false)}
          className={`block px-3 py-2 rounded-lg text-sm transition-colors ${
            ativo(l.href) ? "bg-blue-600 text-white font-medium" : "text-slate-300 hover:bg-slate-800 hover:text-white"
          }`}
        >
          {l.label}
        </Link>
      ))}
    </nav>
  );

  const rodape = (
    <div className="border-t border-slate-800 pt-3 mt-3">
      <p className="text-sm text-slate-300">{name}</p>
      <p className="text-xs text-slate-500 mb-2">@{username}</p>
      <LogoutButton />
    </div>
  );

  return (
    <>
      {/* Barra de topo — só no mobile */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center gap-3 bg-slate-950 border-b border-slate-800 px-4 py-3 print:hidden">
        <button
          onClick={() => setAberto(true)}
          aria-label="Abrir menu"
          className="text-slate-200 hover:text-white p-1 -ml-1"
        >
          <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <line x1="3" y1="6" x2="21" y2="6" />
            <line x1="3" y1="12" x2="21" y2="12" />
            <line x1="3" y1="18" x2="21" y2="18" />
          </svg>
        </button>
        <Marca compacta />
        <div className="ml-auto">{!restrito && <SinoAlertas />}</div>
      </header>

      {/* Barra lateral fixa — só no desktop */}
      <aside className="hidden lg:flex w-64 shrink-0 bg-slate-950 border-r border-slate-800 p-4 flex-col print:hidden">
        <div className="mb-6 flex items-center justify-between gap-2">
          <Marca />
          {!restrito && <SinoAlertas />}
        </div>
        {nav}
        {rodape}
      </aside>

      {/* Drawer sobreposto — só no mobile, quando aberto */}
      {aberto && (
        <div className="lg:hidden fixed inset-0 z-50 print:hidden">
          <div className="absolute inset-0 bg-black/60" onClick={() => setAberto(false)} />
          <div className="absolute inset-y-0 left-0 w-64 max-w-[82%] bg-slate-950 border-r border-slate-800 p-4 flex flex-col">
            <div className="flex items-center justify-between mb-6">
              <Marca />
              <button
                onClick={() => setAberto(false)}
                aria-label="Fechar menu"
                className="text-slate-400 hover:text-white p-1"
              >
                <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="6" y1="6" x2="18" y2="18" />
                  <line x1="18" y1="6" x2="6" y2="18" />
                </svg>
              </button>
            </div>
            {nav}
            {rodape}
          </div>
        </div>
      )}
    </>
  );
}
