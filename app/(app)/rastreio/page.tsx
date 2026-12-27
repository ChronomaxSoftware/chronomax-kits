"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import PainelAlugados from "@/components/rastreio/PainelAlugados";
import { ordemPatrimonio } from "@/lib/alugados";
import { Aviso, botaoPrimario, botaoSecundario, campo, formatarDataHora } from "@/components/equipamentos/ui";
import {
  CODIGO_VALIDADE_HORAS,
  haQuanto,
  linkMapa,
  linkMapaEmbutido,
  SENHA_MINIMA_APARELHO,
  avisosDiag,
  situacaoAparelho,
  situacaoTrava,
  type Diag,
  type Situacao,
} from "@/lib/rastreio";

/** Versão atual do app (public/rastreio-chronomax.apk). */
const VERSAO_APP = "1.2";

type Senha = { id: string; em: string; por: string } | null;

function lerDiag(c: LinhaRastreio): Diag | null {
  try {
    return c.ativado_em && c.diag ? (JSON.parse(c.diag) as Diag) : null;
  } catch {
    return null;
  }
}

/** Avisos do que falta liberar no celular + app desatualizado + travas. */
function avisos(c: LinhaRastreio, senha: Senha): string[] {
  if (!c.ativado_em) return [];
  const d = lerDiag(c);
  const a = avisosDiag(d);
  const trava = situacaoTrava(d);
  if (trava === "liberado") a.push("travas liberadas (voltam sozinhas em até 30 min)");
  if (trava === "falta_senha") a.push("pronto para travar: falta receber a senha de administrador");
  if (d?.senha && senha && d.senha !== senha.id) a.push("ainda com a senha de administrador antiga (troca no próximo envio)");
  if (c.versao_app && c.versao_app !== VERSAO_APP) a.unshift(`app desatualizado (v${c.versao_app}) — instale o APK de novo por cima`);
  return a;
}
import type { LinhaRastreio } from "@/lib/rastreio-db";

type Ponto = { tipo: string; em: string; lat: number | null; lng: number | null; precisao: number | null; bateria: number | null; carregando: number | null };

const SITUACAO: Record<Situacao, { rotulo: string; cor: string; bolinha: string }> = {
  com_sinal: { rotulo: "Com sinal", cor: "border-emerald-500/40 bg-emerald-500/10 text-emerald-300", bolinha: "🟢" },
  sem_sinal: { rotulo: "Sem sinal", cor: "border-amber-500/40 bg-amber-500/10 text-amber-300", bolinha: "🟡" },
  sumido: { rotulo: "Sumido (+24 h)", cor: "border-red-500/40 bg-red-500/10 text-red-300", bolinha: "🔴" },
  aguardando: { rotulo: "Aguardando app", cor: "border-blue-500/40 bg-blue-500/10 text-blue-300", bolinha: "🔵" },
  nao_instalado: { rotulo: "Sem app", cor: "border-slate-600 bg-slate-800 text-slate-400", bolinha: "⚪" },
};
const ORDEM: Situacao[] = ["sumido", "sem_sinal", "com_sinal", "aguardando", "nao_instalado"];

const TIPO_PONTO: Record<string, string> = {
  ligou: "⚡ Ligou",
  periodico: "📍 Posição",
  desligou: "⏻ Desligando",
  manual: "👆 Enviado na mão",
  ativado: "✅ App ativado",
};

function onde(c: LinhaRastreio): string {
  if (c.evento_id) return `#${c.evento_numero} · ${c.evento_nome}${c.evento_uf ? ` (${c.evento_uf})` : ""}`;
  if (c.base_nome) return `Base ${c.base_nome}${c.base_uf ? "/" + c.base_uf : ""}`;
  return "—";
}

function Bateria({ b, carregando }: { b: number | null; carregando: number | null }) {
  if (b == null) return <span className="text-slate-500">—</span>;
  const cor = b <= 15 ? "text-red-300" : b <= 30 ? "text-amber-300" : "text-slate-200";
  return (
    <span className={cor}>
      {carregando ? "🔌" : "🔋"} {b}%
    </span>
  );
}

export default function RastreioPage() {
  const [dados, setDados] = useState<{ agora: string; celulares: LinhaRastreio[]; senha: Senha } | null>(null);
  const [erro, setErro] = useState("");
  const [ok, setOk] = useState("");
  const [busca, setBusca] = useState("");
  const [filtro, setFiltro] = useState<Situacao | "todos">("todos");
  const [aberto, setAberto] = useState<number | null>(null);
  const [historico, setHistorico] = useState<Ponto[] | null>(null);
  const [codigo, setCodigo] = useState<{ id: number; patrimonio: string; codigo: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [origem, setOrigem] = useState("");
  const [novaSenha, setNovaSenha] = useState("");
  const [novaSenha2, setNovaSenha2] = useState("");
  useEffect(() => setOrigem(window.location.origin), []);

  const carregar = useCallback(async () => {
    const r = await fetch("/api/rastreio", { cache: "no-store" });
    if (!r.ok) return setErro("Não consegui carregar o rastreio.");
    setDados(await r.json());
  }, []);

  useEffect(() => {
    carregar();
    const t = setInterval(carregar, 60_000);
    return () => clearInterval(t);
  }, [carregar]);

  useEffect(() => {
    setHistorico(null);
    if (aberto == null) return;
    fetch(`/api/rastreio/${aberto}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : []))
      .then(setHistorico);
  }, [aberto, dados?.agora]);

  const agora = useMemo(() => (dados ? new Date(dados.agora) : new Date()), [dados]);
  const lista = useMemo(
    () => (dados?.celulares || []).map((c) => ({ ...c, situacao: situacaoAparelho(c, agora) })),
    [dados, agora]
  );
  const contagem = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of lista) m[c.situacao] = (m[c.situacao] || 0) + 1;
    return m;
  }, [lista]);
  const visiveis = useMemo(() => {
    const q = busca.trim().toLowerCase();
    return lista
      .filter((c) => filtro === "todos" || c.situacao === filtro)
      .filter(
        (c) =>
          !q ||
          [c.patrimonio, c.alugado ? "alugado" : null, c.locadora, c.numero_chip, c.evento_nome, c.evento_numero, c.base_nome, c.com_tecnico, c.tecnicos_prova, c.modelo]
            .filter(Boolean)
            .some((s) => String(s).toLowerCase().includes(q))
      )
      .sort((a, b) => ORDEM.indexOf(a.situacao) - ORDEM.indexOf(b.situacao) || ordemPatrimonio(a.patrimonio, b.patrimonio));
  }, [lista, filtro, busca]);

  async function gerarCodigo(c: LinhaRastreio) {
    if (c.ativado_em && !confirm(`O celular ${c.patrimonio} já está com o app ativo. Gerar código novo desliga o app atual até digitar o novo código. Continuar?`)) return;
    setOcupado(true);
    setErro("");
    const r = await fetch(`/api/rastreio/${c.id}`, { method: "POST" });
    const j = await r.json().catch(() => ({}));
    setOcupado(false);
    if (!r.ok) return setErro(j.error || "Erro ao gerar o código");
    setCodigo({ id: c.id, patrimonio: j.patrimonio, codigo: j.codigo });
    carregar();
  }

  async function salvarSenha(e: React.FormEvent) {
    e.preventDefault();
    setErro("");
    setOk("");
    if (novaSenha !== novaSenha2) return setErro("As duas senhas não são iguais.");
    setOcupado(true);
    try {
      const r = await fetch("/api/rastreio/senha", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ senha: novaSenha }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setErro(j.error || "Erro ao salvar a senha");
      setNovaSenha("");
      setNovaSenha2("");
      setOk("Senha de administrador salva. Cada celular recebe no próximo envio (até 15 min com internet).");
      carregar();
    } catch {
      setErro("Sem conexão. A senha não foi salva.");
    } finally {
      setOcupado(false);
    }
  }

  async function parar(c: LinhaRastreio) {
    if (!confirm(`Parar de rastrear o celular ${c.patrimonio}? O histórico de posições dele será apagado.${lerDiag(c)?.dono ? " As travas continuam no celular: para tirar, use a Área do administrador no app." : ""}`)) return;
    setOcupado(true);
    const r = await fetch(`/api/rastreio/${c.id}`, { method: "DELETE" });
    setOcupado(false);
    if (!r.ok) return setErro("Erro ao parar o rastreio");
    setOk(`Rastreio do ${c.patrimonio} removido.`);
    if (aberto === c.id) setAberto(null);
    carregar();
  }

  const senha = dados?.senha ?? null;
  const travados = lista.filter((c) => situacaoTrava(lerDiag(c)) === "travado").length;
  const sel = lista.find((c) => c.id === aberto) || null;

  return (
    <div className="space-y-5 max-w-6xl">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-white">📍 Rastreio dos celulares</h1>
          <p className="text-sm text-slate-400">
            O app manda a posição quando o celular <strong>liga</strong> e depois a cada <strong>15 min</strong>. Atualiza sozinho a cada minuto.
          </p>
        </div>
        <button onClick={carregar} className={botaoSecundario}>🔄 Atualizar</button>
      </div>

      {erro && <Aviso texto={erro} tipo="erro" onFechar={() => setErro("")} />}
      {ok && <Aviso texto={ok} tipo="ok" onFechar={() => setOk("")} />}

      {/* Resumo + filtro */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => setFiltro("todos")}
          className={`rounded-lg border px-3 py-1.5 text-sm ${filtro === "todos" ? "border-blue-500 bg-blue-600 text-white" : "border-slate-700 bg-slate-900 text-slate-300"}`}
        >
          Todos <strong>{lista.length}</strong>
        </button>
        {ORDEM.map((s) => (
          <button
            key={s}
            onClick={() => setFiltro(filtro === s ? "todos" : s)}
            className={`rounded-lg border px-3 py-1.5 text-sm ${filtro === s ? "ring-2 ring-blue-500 " : ""}${SITUACAO[s].cor}`}
          >
            {SITUACAO[s].bolinha} {SITUACAO[s].rotulo} <strong>{contagem[s] || 0}</strong>
          </button>
        ))}
      </div>

      <input
        className={campo + " max-w-md"}
        placeholder="Buscar patrimônio, chip, prova, base, técnico…"
        value={busca}
        onChange={(e) => setBusca(e.target.value)}
      />

      {/* Código de pareamento (aparece só uma vez) */}
      {codigo && (
        <div className="rounded-xl border border-blue-500/50 bg-blue-500/10 p-4 text-sm text-slate-200">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-slate-300">Código do celular <strong className="text-white">{codigo.patrimonio}</strong>:</p>
              <p className="my-2 font-mono text-4xl font-bold tracking-[0.3em] text-white select-all">{codigo.codigo}</p>
              <p className="text-slate-400">
                No celular, abra o app <strong>Rastreio Chronomax</strong>, digite o patrimônio <strong>{codigo.patrimonio}</strong> e este código.
                Vale {CODIGO_VALIDADE_HORAS} h e só uma vez — anote agora, ele não aparece de novo.
              </p>
            </div>
            <button onClick={() => setCodigo(null)} aria-label="Fechar" className="text-slate-400 hover:text-white">✕</button>
          </div>
        </div>
      )}

      {/* Detalhe do celular escolhido */}
      {sel && (
        <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-4 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold text-white">
                {SITUACAO[sel.situacao].bolinha} {sel.patrimonio}{" "}
                <span className="text-sm font-normal text-slate-400">{sel.modelo || ""}</span>
              </h2>
              <p className="text-sm text-slate-400">
                {onde(sel)}
                {sel.com_tecnico ? ` · com ${sel.com_tecnico}` : sel.tecnicos_prova ? ` · técnicos: ${sel.tecnicos_prova}` : ""}
              </p>
            </div>
            <button onClick={() => setAberto(null)} className={botaoSecundario}>Fechar</button>
          </div>
          {avisos(sel, senha).length > 0 && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm text-amber-200">
              <p className="font-semibold">⚠ Ajustar no celular (Configurações → Apps → Rastreio Chronomax):</p>
              <ul className="mt-1 list-disc pl-5">
                {avisos(sel, senha).map((a) => (
                  <li key={a}>{a}</li>
                ))}
              </ul>
            </div>
          )}
          {sel.lat != null && sel.lng != null ? (
            <>
              <iframe
                title={`Mapa do ${sel.patrimonio}`}
                src={linkMapaEmbutido(sel.lat, sel.lng)}
                className="h-80 w-full rounded-lg border border-slate-700"
                loading="lazy"
              />
              <p className="text-sm text-slate-300">
                Última posição {haQuanto(sel.posicao_em, agora)} ({formatarDataHora(sel.posicao_em)})
                {sel.precisao != null ? ` · precisão ~${Math.round(sel.precisao)} m` : ""} ·{" "}
                <a href={linkMapa(sel.lat, sel.lng)} target="_blank" rel="noreferrer" className="text-blue-400 hover:text-blue-300">
                  Abrir no Google Maps ↗
                </a>
              </p>
            </>
          ) : (
            <p className="text-sm text-slate-400">Ainda sem posição registrada (o GPS pode demorar no 1º envio ou a localização está desligada).</p>
          )}
          <div>
            <h3 className="mb-1 text-sm font-semibold text-slate-200">Histórico (últimos 200)</h3>
            {!historico ? (
              <p className="text-sm text-slate-500">Carregando…</p>
            ) : historico.length === 0 ? (
              <p className="text-sm text-slate-500">Nada ainda.</p>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-lg border border-slate-800">
                <table className="w-full text-sm">
                  <tbody>
                    {historico.map((p, i) => (
                      <tr key={i} className="border-b border-slate-800 last:border-0">
                        <td className="px-2 py-1 text-slate-400 whitespace-nowrap">{formatarDataHora(p.em)}</td>
                        <td className="px-2 py-1 text-slate-200">{TIPO_PONTO[p.tipo] || p.tipo}</td>
                        <td className="px-2 py-1"><Bateria b={p.bateria} carregando={p.carregando} /></td>
                        <td className="px-2 py-1">
                          {p.lat != null && p.lng != null ? (
                            <a href={linkMapa(p.lat, p.lng)} target="_blank" rel="noreferrer" className="text-blue-400 hover:text-blue-300">
                              ver no mapa ↗
                            </a>
                          ) : (
                            <span className="text-slate-500">sem posição</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Lista */}
      {!dados ? (
        <p className="text-slate-400">Carregando…</p>
      ) : lista.length === 0 ? (
        <p className="text-slate-400">
          Nenhum celular no <Link href="/equipamentos" className="text-blue-400">Inventário</Link>. Cadastre os celulares por patrimônio primeiro.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-slate-800">
          <table className="w-full text-sm">
            <thead className="bg-slate-900 text-left text-xs uppercase text-slate-400">
              <tr>
                <th className="px-3 py-2">Celular</th>
                <th className="px-3 py-2">Situação</th>
                <th className="px-3 py-2">Último sinal</th>
                <th className="px-3 py-2">Ligou / desligou</th>
                <th className="px-3 py-2">Bateria</th>
                <th className="px-3 py-2">Onde está (Kits)</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visiveis.map((c) => (
                <tr key={c.id} className={`border-t border-slate-800 ${aberto === c.id ? "bg-blue-500/5" : ""}`}>
                  <td className="px-3 py-2">
                    <div className="font-medium text-white">
                      {c.patrimonio}
                      {!!c.alugado && <span className="ml-1.5 rounded-full border border-amber-500/40 px-1.5 py-0.5 text-xs font-normal text-amber-300">Alugado</span>}
                    </div>
                    <div className="text-xs text-slate-500">{c.numero_chip || c.modelo || ""}</div>
                  </td>
                  <td className="px-3 py-2">
                    <span className={`inline-block whitespace-nowrap rounded-full border px-2 py-0.5 text-xs ${SITUACAO[c.situacao].cor}`}>
                      {SITUACAO[c.situacao].bolinha} {SITUACAO[c.situacao].rotulo}
                    </span>
                    {situacaoTrava(lerDiag(c)) === "travado" && (
                      <span className="ml-1 whitespace-nowrap text-xs text-emerald-300">🔒 Travado</span>
                    )}
                    {avisos(c, senha).length > 0 && (
                      <div className="mt-1 text-xs text-amber-300" title={avisos(c, senha).join("\n")}>
                        ⚠ {avisos(c, senha).length === 1 ? avisos(c, senha)[0] : `${avisos(c, senha).length} ajustes no celular`}
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-2 text-slate-300 whitespace-nowrap" title={formatarDataHora(c.ultimo_sinal_em)}>
                    {c.ativado_em ? haQuanto(c.ultimo_sinal_em, agora) : "—"}
                  </td>
                  <td className="px-3 py-2 text-xs text-slate-400 whitespace-nowrap">
                    {c.ultimo_ligou_em && <div>⚡ {formatarDataHora(c.ultimo_ligou_em)}</div>}
                    {c.ultimo_desligou_em && <div>⏻ {formatarDataHora(c.ultimo_desligou_em)}</div>}
                    {!c.ultimo_ligou_em && !c.ultimo_desligou_em && "—"}
                  </td>
                  <td className="px-3 py-2 whitespace-nowrap"><Bateria b={c.bateria} carregando={c.carregando} /></td>
                  <td className="px-3 py-2 text-slate-300">
                    <div>
                      {c.evento_id ? (
                        <Link href={`/eventos/${c.evento_id}`} className="hover:text-blue-300">{onde(c)}</Link>
                      ) : (
                        onde(c)
                      )}
                    </div>
                    {(c.com_tecnico || c.tecnicos_prova) && (
                      <div className="text-xs text-slate-500">{c.com_tecnico ? `com ${c.com_tecnico}` : c.tecnicos_prova}</div>
                    )}
                  </td>
                  <td className="px-3 py-2">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {c.ativado_em && (
                        <button onClick={() => setAberto(aberto === c.id ? null : c.id)} className={botaoPrimario + " !px-3 !py-1"}>
                          🗺️ Mapa
                        </button>
                      )}
                      <button disabled={ocupado} onClick={() => gerarCodigo(c)} className={botaoSecundario + " !py-1"}>
                        {c.ativado_em || c.codigo_hash ? "🔑 Novo código" : "🔑 Gerar código"}
                      </button>
                      {(c.ativado_em || c.codigo_hash) && (
                        <button disabled={ocupado} onClick={() => parar(c)} className="rounded-lg px-2 py-1 text-xs text-slate-400 hover:text-red-300" title="Parar de rastrear">
                          ✕
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dados && <PainelAlugados celulares={dados.celulares} aoMudar={carregar} />}

      {/* Travas */}
      <details className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-sm text-slate-300">
        <summary className="cursor-pointer font-semibold text-white">
          🔒 Travas e senha de administrador — {travados} travado{travados === 1 ? "" : "s"}
        </summary>
        <div className="mt-3 space-y-3">
          <p>
            No celular travado não dá para desinstalar o app, apagar os dados dele, desligar a localização nem restaurar de fábrica pelas
            Configurações. Para liberar: app <strong>Rastreio Chronomax</strong> → <strong>🔐 Área do administrador</strong> → esta senha.
          </p>
          <p>
            A trava é ativada <strong>por cabo USB</strong>, uma vez por celular, com o app já instalado e pareado (arquivo{" "}
            <strong>TRAVAR CELULAR.bat</strong>). Depois disso o app só trava quando recebe a senha.
          </p>
          <form onSubmit={salvarSenha} className="flex flex-wrap items-end gap-2">
            <label className="block">
              <span className="mb-1 block text-slate-400">{senha ? "Trocar a senha" : "Criar a senha"} (mín. {SENHA_MINIMA_APARELHO})</span>
              <input type="password" autoComplete="new-password" maxLength={64} value={novaSenha} onChange={(e) => setNovaSenha(e.target.value)} className={campo} />
            </label>
            <label className="block">
              <span className="mb-1 block text-slate-400">Repita</span>
              <input type="password" autoComplete="new-password" maxLength={64} value={novaSenha2} onChange={(e) => setNovaSenha2(e.target.value)} className={campo} />
            </label>
            <button type="submit" disabled={ocupado || !novaSenha} className={botaoPrimario}>Salvar senha</button>
          </form>
          <p className="text-slate-500">
            {senha ? `Definida em ${formatarDataHora(senha.em)} por ${senha.por}.` : "Nenhuma senha definida: nenhum celular trava ainda."} O Kits não
            mostra a senha. Se esquecer, crie outra: o celular recebe quando tiver internet.
          </p>
        </div>
      </details>

      {/* Instalação */}
      <details className="rounded-xl border border-slate-800 bg-slate-900/40 p-4 text-sm text-slate-300">
        <summary className="cursor-pointer font-semibold text-white">📲 Como instalar o app no celular (Android)</summary>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5">
          <li>
            No celular, abra no Chrome:{" "}
            <a href="/rastreio-chronomax.apk" className="font-mono text-blue-400 hover:text-blue-300">
              {origem}/rastreio-chronomax.apk
            </a>{" "}
            e instale (permitir &quot;instalar apps desconhecidos&quot; para o Chrome, se pedir).
          </li>
          <li>Aqui na lista, clique em <strong>🔑 Gerar código</strong> no patrimônio desse celular.</li>
          <li>Abra o app <strong>Rastreio Chronomax</strong>, digite o patrimônio e o código e toque em <strong>Ativar</strong>.</li>
          <li>
            O app pede as permissões em sequência: localização <strong>&quot;Permitir o tempo todo&quot;</strong>, notificações e
            <strong> sem restrição de bateria</strong>. Aceite todas — sem elas o Android para o app.
          </li>
          <li>Pronto: aparece a notificação fixa &quot;Aparelho da empresa – localização ativa&quot; e o celular fica 🟢 aqui em até 1 min.</li>
        </ol>
        <p className="mt-3 text-slate-500">
          Celular desligado ou sem bateria não manda nada: fica a última posição antes de desligar. Sem internet, o app guarda e manda quando voltar.
        </p>
      </details>
    </div>
  );
}
