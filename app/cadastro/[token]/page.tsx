"use client";

import { use, useEffect, useState } from "react";
import { formatarCelular, formatarCpf, validarCadastro } from "@/lib/cadastro-staff";

type Info = {
  prova: { nome: string; data: string; cidade: string | null; uf: string | null };
  pedir_setor: boolean;
  pedir_pelotao: boolean;
  setores: string[];
};

const VAZIO = { nome: "", cpf: "", celular: "", setor: "", pelotao: "" };
const caixa = "w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-3 text-base text-white focus:outline-none focus:border-blue-500";

/** Formulário público do staff (aberto pelo link da prova, sem login). */
export default function CadastroStaffPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<Info | null>(null);
  const [invalido, setInvalido] = useState("");
  const [f, setF] = useState(VAZIO);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [pronto, setPronto] = useState(false);
  const url = `/api/cadastro-staff/${encodeURIComponent(token)}`;

  useEffect(() => {
    fetch(url)
      .then(async (r) => {
        const d = await r.json().catch(() => ({}));
        if (r.ok) setInfo(d);
        else setInvalido(d.error || "Link inválido.");
      })
      .catch(() => setInvalido("Sem conexão. Tente abrir o link de novo."));
  }, [url]);

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!info) return;
    const v = validarCadastro(f, info);
    if ("erro" in v) return setErro(v.erro);
    setErro("");
    setEnviando(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(v.dados),
      });
      if (r.ok) {
        setPronto(true);
        setF(VAZIO);
      } else setErro((await r.json().catch(() => ({}))).error || "Não foi possível enviar. Tente de novo.");
    } catch {
      setErro("Sem conexão. Tente de novo.");
    } finally {
      setEnviando(false);
    }
  }

  const mudar = (k: keyof typeof VAZIO, v: string) => setF((a) => ({ ...a, [k]: v }));

  return (
    <main className="min-h-screen bg-slate-900 flex items-start sm:items-center justify-center p-4">
      <div className="bg-slate-800 p-6 rounded-2xl shadow-xl w-full max-w-sm">
        <h1 className="text-2xl font-bold text-white">Cadastro do staff</h1>
        {info && (
          <p className="text-slate-300 text-sm mt-1">
            {info.prova.nome}
            <span className="block text-slate-400">
              {info.prova.data}
              {info.prova.cidade ? ` · ${info.prova.cidade}${info.prova.uf ? `/${info.prova.uf}` : ""}` : ""}
            </span>
          </p>
        )}

        <div className="mt-6">
          {invalido ? (
            <p className="text-amber-300">{invalido}</p>
          ) : !info ? (
            <p className="text-slate-400">Carregando…</p>
          ) : pronto ? (
            <div role="status">
              <p className="text-green-400 text-lg font-semibold">✓ Cadastro enviado!</p>
              <p className="text-slate-300 text-sm mt-1 mb-6">Pode fechar esta página.</p>
              <button onClick={() => setPronto(false)} className="w-full bg-slate-700 hover:bg-slate-600 text-white py-3 rounded-lg">
                Cadastrar outra pessoa
              </button>
            </div>
          ) : (
            <form onSubmit={enviar} noValidate className="space-y-4">
              <div>
                <label htmlFor="nome" className="block text-sm text-slate-300 mb-1">Nome completo</label>
                <input id="nome" autoComplete="name" autoCapitalize="words" maxLength={120} value={f.nome} onChange={(e) => mudar("nome", e.target.value)} className={caixa} />
              </div>
              <div>
                <label htmlFor="cpf" className="block text-sm text-slate-300 mb-1">CPF</label>
                <input id="cpf" inputMode="numeric" autoComplete="off" placeholder="000.000.000-00" value={f.cpf} onChange={(e) => mudar("cpf", formatarCpf(e.target.value))} className={caixa} />
              </div>
              <div>
                <label htmlFor="celular" className="block text-sm text-slate-300 mb-1">Celular com DDD</label>
                <input id="celular" type="tel" autoComplete="tel" placeholder="(11) 90000-0000" value={f.celular} onChange={(e) => mudar("celular", formatarCelular(e.target.value))} className={caixa} />
              </div>
              {info.pedir_setor && (
                <div>
                  <label htmlFor="setor" className="block text-sm text-slate-300 mb-1">Setor</label>
                  {info.setores.length > 0 ? (
                    <select id="setor" value={f.setor} onChange={(e) => mudar("setor", e.target.value)} className={caixa}>
                      <option value="">Escolha…</option>
                      {info.setores.map((s) => (
                        <option key={s}>{s}</option>
                      ))}
                    </select>
                  ) : (
                    <input id="setor" maxLength={60} value={f.setor} onChange={(e) => mudar("setor", e.target.value)} className={caixa} />
                  )}
                </div>
              )}
              {info.pedir_pelotao && (
                <div>
                  <label htmlFor="pelotao" className="block text-sm text-slate-300 mb-1">Pelotão</label>
                  <input id="pelotao" maxLength={60} value={f.pelotao} onChange={(e) => mudar("pelotao", e.target.value)} className={caixa} />
                </div>
              )}
              {erro && <p role="alert" className="text-red-400 text-sm">{erro}</p>}
              <button type="submit" disabled={enviando} className="w-full bg-green-600 hover:bg-green-700 disabled:bg-slate-600 text-white font-medium py-3 rounded-lg">
                {enviando ? "Enviando…" : "Enviar cadastro"}
              </button>
              <p className="text-xs text-slate-400">Seus dados vão para a equipe da Chronomax responsável por esta prova.</p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
