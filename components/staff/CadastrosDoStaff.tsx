"use client";

import { useEffect, useState } from "react";
import PainelCadastroStaff from "@/components/staff/PainelCadastroStaff";
import { provaPadrao } from "@/lib/staff-prova";
import { parseDataBR } from "@/lib/semana";

type Prova = { id: number; numero: string; nome: string; data: string; cadastros: number };

/** Aba Cadastros: escolhe a prova e mostra o link + a lista (escritório e técnico liberado). */
export default function CadastrosDoStaff() {
  const [provas, setProvas] = useState<Prova[] | null>(null);
  const [provaId, setProvaId] = useState<number | null>(null);
  const [erro, setErro] = useState("");

  useEffect(() => {
    fetch("/api/staff/cadastros")
      .then(async (r) => {
        if (!r.ok) throw new Error();
        const lista: Prova[] = await r.json();
        const t = (p: Prova) => parseDataBR(p.data)?.getTime() ?? 0;
        lista.sort((a, b) => t(a) - t(b));
        setProvas(lista);
        setProvaId(provaPadrao(lista)?.id ?? null);
      })
      .catch(() => setErro("Não foi possível carregar as provas. Atualize a página."));
  }, []);

  if (erro) return <p className="text-red-400 text-sm">{erro}</p>;
  if (provas === null) return <p className="text-slate-400 text-sm">Carregando…</p>;
  if (provas.length === 0) {
    return (
      <p className="bg-slate-800 rounded-xl p-4 text-sm text-slate-400">
        Nenhuma prova disponível. O técnico só vê as provas que o escritório liberou para ele.
      </p>
    );
  }
  return (
    <div className="space-y-4">
      <select
        aria-label="Prova"
        value={provaId ?? ""}
        onChange={(e) => setProvaId(Number(e.target.value))}
        className="w-full sm:max-w-md bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-white"
      >
        {provas.map((p) => (
          <option key={p.id} value={p.id}>
            {p.data} · #{p.numero} {p.nome} ({p.cadastros})
          </option>
        ))}
      </select>
      {provaId && <PainelCadastroStaff key={provaId} eventoId={provaId} />}
    </div>
  );
}
