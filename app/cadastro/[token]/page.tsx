"use client";

import { use, useEffect, useState } from "react";
import { ERRO_APARELHO, cpfValido, formatarCpf, numeroAparelho, validarCadastro } from "@/lib/cadastro-staff";

type Info = {
  prova: { nome: string; data: string; cidade: string | null; uf: string | null };
  pedir_setor: boolean;
  pedir_pelotao: boolean;
  setores: string[];
};

const VAZIO = { nome: "", cpf: "", celular: "", setor: "", pelotao: "" };
const caixa = "w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-3 text-base text-white focus:outline-none focus:border-blue-500";

/** Formulário público do staff (QR/link da prova, sem login): CPF primeiro; quem já tem cadastro só digita o novo celular. */
export default function CadastroStaffPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [info, setInfo] = useState<Info | null>(null);
  const [invalido, setInvalido] = useState("");
  const [f, setF] = useState(VAZIO);
  const [erro, setErro] = useState("");
  const [enviando, setEnviando] = useState(false);
  const [pronto, setPronto] = useState("");
  // cpf → (já tem cadastro) trocar | (primeira vez) cadastrar
  const [etapa, setEtapa] = useState<"cpf" | "trocar" | "cadastrar">("cpf");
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

  function recomecar() {
    setF(VAZIO);
    setErro("");
    setPronto("");
    setEtapa("cpf");
  }

  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    if (!info) return;
    let corpo: Record<string, unknown>;
    if (etapa === "cpf") {
      if (!cpfValido(f.cpf)) return setErro("CPF inválido. Confira os números.");
      corpo = { acao: "consultar", cpf: f.cpf };
    } else if (etapa === "trocar") {
      if (!numeroAparelho(f.celular)) return setErro(ERRO_APARELHO);
      corpo = { acao: "trocar", cpf: f.cpf, celular: f.celular };
    } else {
      const v = validarCadastro(f, info);
      if ("erro" in v) return setErro(v.erro);
      corpo = { acao: "cadastrar", ...v.dados };
    }
    setErro("");
    setEnviando(true);
    try {
      const r = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) setErro(d.error || "Não foi possível enviar. Tente de novo.");
      else if (etapa === "cpf") setEtapa(d.cadastrado ? "trocar" : "cadastrar");
      else setPronto(numeroAparelho(f.celular) || "");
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
              <p className="text-green-400 text-lg font-semibold">✓ Celular {pronto} registrado!</p>
              <p className="text-slate-300 text-sm mt-1 mb-6">
                Se trocar de celular, escaneie o QR Code de novo e digite o novo número.
              </p>
              <button onClick={recomecar} className="w-full bg-slate-700 hover:bg-slate-600 text-white py-3 rounded-lg">
                Registrar outra pessoa
              </button>
            </div>
          ) : (
            <form onSubmit={enviar} noValidate className="space-y-4">
              {etapa === "cpf" ? (
                <div>
                  <label htmlFor="cpf" className="block text-sm text-slate-300 mb-1">Digite o seu CPF</label>
                  <input id="cpf" inputMode="numeric" autoComplete="off" autoFocus placeholder="000.000.000-00" value={f.cpf} onChange={(e) => mudar("cpf", formatarCpf(e.target.value))} className={caixa} />
                </div>
              ) : (
                <p className="text-sm text-slate-300">
                  CPF {f.cpf}{" "}
                  <button type="button" onClick={recomecar} className="text-blue-400 underline">
                    corrigir
                  </button>
                  {etapa === "trocar" && <span className="block mt-2 text-white">Você já tem cadastro. Digite só o novo celular.</span>}
                </p>
              )}
              {etapa === "cadastrar" && (
                <div>
                  <label htmlFor="nome" className="block text-sm text-slate-300 mb-1">Nome completo</label>
                  <input id="nome" autoFocus autoComplete="name" autoCapitalize="words" maxLength={120} value={f.nome} onChange={(e) => mudar("nome", e.target.value)} className={caixa} />
                </div>
              )}
              {etapa !== "cpf" && (
                <div>
                  <label htmlFor="celular" className="block text-sm text-slate-300 mb-1">Número do celular que está pegando</label>
                  <input id="celular" autoComplete="off" autoCapitalize="characters" maxLength={30} autoFocus={etapa === "trocar"} value={f.celular} onChange={(e) => mudar("celular", e.target.value)} aria-describedby="ajuda-celular" className={caixa} />
                  <p id="ajuda-celular" className="text-xs text-slate-400 mt-1">É o número da etiqueta do aparelho da Chronomax, não o seu telefone.</p>
                </div>
              )}
              {etapa === "cadastrar" && info.pedir_setor && (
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
              {etapa === "cadastrar" && info.pedir_pelotao && (
                <div>
                  <label htmlFor="pelotao" className="block text-sm text-slate-300 mb-1">Pelotão</label>
                  <input id="pelotao" maxLength={60} value={f.pelotao} onChange={(e) => mudar("pelotao", e.target.value)} className={caixa} />
                </div>
              )}
              {erro && <p role="alert" className="text-red-400 text-sm">{erro}</p>}
              <button type="submit" disabled={enviando} className="w-full bg-green-600 hover:bg-green-700 disabled:bg-slate-600 text-white font-medium py-3 rounded-lg">
                {enviando ? "Enviando…" : etapa === "cpf" ? "Continuar" : etapa === "trocar" ? "Trocar celular" : "Enviar cadastro"}
              </button>
              <p className="text-xs text-slate-400">Seus dados vão para a equipe da Chronomax responsável por esta prova.</p>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
