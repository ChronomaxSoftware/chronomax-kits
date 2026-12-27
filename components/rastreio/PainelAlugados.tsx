"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { Aviso, botaoPrimario, botaoSecundario, campo, formatarDataHora, rotulo } from "@/components/equipamentos/ui";
import { dataCurta, ordemPatrimonio } from "@/lib/alugados";
import { hojeBR } from "@/lib/conferencia-diaria";
import { CODIGO_VALIDADE_HORAS } from "@/lib/rastreio";
import type { LinhaRastreio } from "@/lib/rastreio-db";
import type { Devolvido } from "@/lib/alugados-db";

type Codigo = { patrimonio: string; codigo: string };
type Base = { id: number; nome: string; uf: string };

const VAZIO = { de: "1", ate: "20", locadora: "", devolver_ate: "", base_id: "" };

/** Celulares alugados: cadastrar em lote, gerar todos os códigos do app e devolver para a locadora. */
export default function PainelAlugados({ celulares, aoMudar }: { celulares: LinhaRastreio[]; aoMudar: () => void }) {
  const [form, setForm] = useState(VAZIO);
  const [bases, setBases] = useState<Base[]>([]);
  const [devolvidos, setDevolvidos] = useState<Devolvido[]>([]);
  const [codigos, setCodigos] = useState<Codigo[] | null>(null);
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");

  const alugados = celulares.filter((c) => c.alugado).sort((a, b) => ordemPatrimonio(a.patrimonio, b.patrimonio));
  const semApp = alugados.filter((c) => !c.ativado_em).length;
  const escolhidos = alugados.filter((c) => marcados.has(c.id));
  const todos = alugados.length > 0 && escolhidos.length === alugados.length;

  const carregarDevolvidos = useCallback(async () => {
    const r = await fetch("/api/rastreio/alugados", { cache: "no-store" }).catch(() => null);
    if (r?.ok) setDevolvidos(await r.json());
  }, []);

  useEffect(() => {
    carregarDevolvidos();
    fetch("/api/bases")
      .then((r) => (r.ok ? r.json() : []))
      .then(setBases)
      .catch(() => {});
  }, [carregarDevolvidos]);

  async function enviar<T>(corpo: unknown): Promise<T | null> {
    setErro("");
    setOk("");
    setOcupado(true);
    try {
      const r = await fetch("/api/rastreio/alugados", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(corpo),
      });
      const j = await r.json().catch(() => ({}));
      if (r.ok) return j as T;
      setErro(j.error || "Não foi possível salvar.");
    } catch {
      setErro("Sem conexão. Atualize a página para ver se salvou.");
    } finally {
      setOcupado(false);
    }
    return null;
  }

  async function cadastrar(e: React.FormEvent) {
    e.preventDefault();
    const r = await enviar<{ cadastrados: number }>({ acao: "cadastrar", ...form });
    if (!r) return;
    setOk(`${r.cadastrados} celulares alugados cadastrados. Agora gere os códigos do app.`);
    setForm(VAZIO);
    aoMudar();
  }

  async function gerarCodigos() {
    const r = await enviar<{ codigos: Codigo[] }>({ acao: "codigos" });
    if (!r) return;
    setCodigos(r.codigos);
    aoMudar();
  }

  async function devolver() {
    const nomes = escolhidos.map((c) => c.patrimonio).join(", ");
    if (!confirm(`Devolver para a locadora: ${nomes}?\n\nEles saem do Inventário e do Rastreio, e o histórico de posições é apagado. Fica só o registro da devolução.`)) return;
    const r = await enviar<{ devolvidos: number }>({ acao: "devolver", ids: escolhidos.map((c) => c.id) });
    if (!r) return;
    setOk(`${r.devolvidos} devolvido(s). Desinstale o app Rastreio Chronomax antes de entregar os aparelhos.`);
    setMarcados(new Set());
    setCodigos(null);
    aoMudar();
    carregarDevolvidos();
  }

  async function imprimir() {
    if (!codigos) return;
    const j = window.open("", "_blank");
    if (!j) return setErro("O navegador bloqueou a janela de impressão. Permita pop-ups para o Kits.");
    const apk = `${window.location.origin}/rastreio-chronomax.apk`;
    const qr = await QRCode.toDataURL(apk, { width: 300, margin: 1 });
    // Só números/letras gerados pelo Kits, mas escapa por garantia
    const e = (s: string) => s.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
    j.document.write(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><title>Códigos dos alugados</title>
<style>body{font-family:Arial;margin:24px;color:#000}img{width:130px;float:right}td,th{border:1px solid #888;padding:7px 14px;text-align:left}
table{border-collapse:collapse;margin-top:16px;clear:both}.c{font:bold 20px monospace;letter-spacing:3px}</style>
<img src="${qr}" alt="QR do app"><h2>Rastreio Chronomax: celulares alugados</h2>
<ol><li>Escaneie o QR no celular e instale o app.</li><li>Digite o patrimônio e o código e toque em Ativar.</li>
<li>Libere tudo o que o app pedir.</li></ol><p>Cada código vale ${CODIGO_VALIDADE_HORAS} horas e uma única vez.</p>
<table><tr><th>Patrimônio</th><th>Código</th><th>Instalado</th></tr>
${codigos.map((c) => `<tr><td><b>${e(c.patrimonio)}</b></td><td class="c">${e(c.codigo)}</td><td>&#9744;</td></tr>`).join("")}</table></html>`);
    j.document.close();
    j.onload = () => j.print();
  }

  function alternar(id: number) {
    setMarcados((s) => {
      const n = new Set(s);
      if (!n.delete(id)) n.add(id);
      return n;
    });
  }

  const hoje = hojeBR();

  return (
    <details className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-sm text-slate-300">
      <summary className="cursor-pointer font-semibold text-white">
        📦 Celulares alugados — {alugados.length === 0 ? "cadastrar" : `${alugados.length} com a gente`}
      </summary>
      <div className="mt-3 space-y-4">
        {erro && <Aviso texto={erro} tipo="erro" onFechar={() => setErro("")} />}
        {ok && <Aviso texto={ok} tipo="ok" onFechar={() => setOk("")} />}

        <form onSubmit={cadastrar} className="grid grid-cols-2 items-end gap-3 md:grid-cols-6">
          <label>
            <span className={rotulo}>Do número</span>
            <input type="number" min={1} required value={form.de} onChange={(e) => setForm({ ...form, de: e.target.value })} className={campo} />
          </label>
          <label>
            <span className={rotulo}>Até o número</span>
            <input type="number" min={1} required value={form.ate} onChange={(e) => setForm({ ...form, ate: e.target.value })} className={campo} />
          </label>
          <label>
            <span className={rotulo}>Locadora</span>
            <input maxLength={80} placeholder="Opcional" value={form.locadora} onChange={(e) => setForm({ ...form, locadora: e.target.value })} className={campo} />
          </label>
          <label>
            <span className={rotulo}>Devolver até</span>
            <input type="date" value={form.devolver_ate} onChange={(e) => setForm({ ...form, devolver_ate: e.target.value })} className={campo} />
          </label>
          <label>
            <span className={rotulo}>Base</span>
            <select value={form.base_id} onChange={(e) => setForm({ ...form, base_id: e.target.value })} className={campo}>
              <option value="">Sem base</option>
              {bases.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.nome}/{b.uf}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" disabled={ocupado} className={botaoPrimario}>
            Cadastrar alugados
          </button>
        </form>

        {alugados.length > 0 && (
          <>
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={gerarCodigos} disabled={ocupado || semApp === 0} className={botaoPrimario}>
                🔑 Gerar códigos ({semApp} sem app)
              </button>
              <button
                onClick={() => setMarcados(todos ? new Set() : new Set(alugados.map((c) => c.id)))}
                className={botaoSecundario}
              >
                {todos ? "Desmarcar todos" : "Marcar todos"}
              </button>
              <button
                onClick={devolver}
                disabled={ocupado || escolhidos.length === 0}
                className="rounded-lg bg-amber-700 px-3 py-2 text-sm text-white hover:bg-amber-600 disabled:opacity-50"
              >
                ↩ Devolver ({escolhidos.length})
              </button>
            </div>

            {codigos && (
              <div className="rounded-xl border border-blue-500/50 bg-blue-500/10 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>
                    Imprima agora: os códigos <strong>não aparecem de novo</strong>. Valem {CODIGO_VALIDADE_HORAS} h, uma vez cada. Gerar outra
                    vez cancela os anteriores.
                  </p>
                  <div className="flex gap-2">
                    <button onClick={imprimir} className={botaoPrimario}>🖨️ Imprimir</button>
                    <button onClick={() => setCodigos(null)} className={botaoSecundario}>Fechar</button>
                  </div>
                </div>
                <ul className="mt-3 grid grid-cols-2 gap-x-6 gap-y-1 sm:grid-cols-3 lg:grid-cols-4">
                  {codigos.map((c) => (
                    <li key={c.patrimonio}>
                      <strong className="inline-block w-8 text-white">{c.patrimonio}</strong>
                      <span className="font-mono tracking-widest text-white select-all">{c.codigo}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
              {alugados.map((c) => {
                const vencido = !!c.devolver_ate && c.devolver_ate < hoje;
                return (
                  <li key={c.id}>
                    <label className="flex h-full cursor-pointer items-start gap-2 rounded-lg border border-slate-700 bg-slate-800 px-3 py-2">
                      <input type="checkbox" className="mt-1" checked={marcados.has(c.id)} onChange={() => alternar(c.id)} />
                      <span>
                        <strong className="text-white">{c.patrimonio}</strong>{" "}
                        <span className="text-xs text-slate-400">
                          {c.ativado_em ? "app ativo" : "sem app"}
                          {c.locadora ? ` · ${c.locadora}` : ""}
                        </span>
                        {c.evento_id && <span className="block text-xs text-violet-300">Na prova #{c.evento_numero}</span>}
                        {c.devolver_ate && (
                          <span className={`block text-xs ${vencido ? "text-red-300" : "text-slate-400"}`}>
                            {vencido ? "⚠ Devolução vencida: " : "Devolver até "}
                            {dataCurta(c.devolver_ate)}
                          </span>
                        )}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
          </>
        )}

        {devolvidos.length > 0 && (
          <details>
            <summary className="cursor-pointer text-slate-400">Já devolvidos ({devolvidos.length})</summary>
            <ul className="mt-2 max-h-60 space-y-1 overflow-y-auto">
              {devolvidos.map((d) => (
                <li key={d.id}>
                  <strong className="text-white">{d.patrimonio}</strong>
                  {[d.modelo, d.numero_serie, d.locadora].filter(Boolean).map((t) => ` · ${t}`)} · devolvido em {formatarDataHora(d.devolvido_em)}
                  {d.devolvido_por ? ` por ${d.devolvido_por}` : ""}
                </li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  );
}
