"use client";

import { useCallback, useEffect, useState } from "react";
import QRCode from "qrcode";
import { formatarCpf, mensagemCadastro } from "@/lib/cadastro-staff";
import { linkWhatsAppSemNumero } from "@/lib/convite-texto";

type Link = { token: string; pedir_setor: boolean; pedir_pelotao: boolean; setores: string[]; fechado: boolean };
type Uso = { id: number; celular: string; pego_em: string; devolvido_em: string | null };
type Cadastro = { id: number; nome: string; cpf: string; setor: string | null; pelotao: string | null; usos: Uso[] };
type Tecnico = { id: number; nome: string; liberado: number };
type Dados = {
  prova: { id: number; numero: string; nome: string; data: string };
  link: Link | null;
  encerrado: string | null;
  cadastros: Cadastro[];
  tecnicos: Tecnico[];
  admin: boolean;
};

const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

const botao = "text-sm px-3 py-2 rounded-lg text-white disabled:opacity-50";
const campo = "w-full min-w-28 bg-slate-900 border border-slate-700 rounded px-2 py-1 text-white";

/**
 * Cadastro do staff de uma prova: link (copiar / WhatsApp / QR), o que o formulário pergunta,
 * quais técnicos podem ver e a lista. O técnico liberado vê o link e a lista, sem as configurações.
 */
export default function PainelCadastroStaff({ eventoId }: { eventoId: number }) {
  const [d, setD] = useState<Dados | null>(null);
  const [erro, setErro] = useState("");
  const [salvando, setSalvando] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const [qr, setQr] = useState("");
  const [setores, setSetores] = useState("");
  const url = `/api/staff/cadastros/${eventoId}`;

  const carregar = useCallback(async () => {
    try {
      const r = await fetch(`/api/staff/cadastros/${eventoId}`);
      const j = await r.json().catch(() => ({}));
      if (!r.ok) return setErro(j.error || "Não foi possível carregar os cadastros.");
      setD(j);
      setSetores((j.link?.setores || []).join(", "));
    } catch {
      setErro("Sem conexão. Tente de novo.");
    }
  }, [eventoId]);

  useEffect(() => {
    carregar();
  }, [carregar]);

  async function enviar(metodo: string, caminho: string, corpo?: unknown) {
    setErro("");
    setSalvando(true);
    try {
      const r = await fetch(caminho, {
        method: metodo,
        headers: { "Content-Type": "application/json" },
        body: corpo ? JSON.stringify(corpo) : undefined,
      });
      if (!r.ok) setErro((await r.json().catch(() => ({}))).error || "Não foi possível salvar.");
      await carregar();
    } catch {
      setErro("Sem conexão. Não foi salvo, tente de novo.");
    } finally {
      setSalvando(false);
    }
  }

  if (!d) return erro ? <p className="text-red-400 text-sm">{erro}</p> : <p className="text-slate-400 text-sm">Carregando…</p>;

  const { link, admin, cadastros } = d;
  // Mesmo aparelho com duas pessoas: alguém trocou sem escanear ou digitou errado
  const comQuem = new Map<string, string[]>();
  for (const c of cadastros) {
    const cel = c.usos.find((u) => !u.devolvido_em)?.celular;
    if (cel) comQuem.set(cel, [...(comQuem.get(cel) || []), c.nome]);
  }
  const config = (c: Partial<Omit<Link, "token">>) => enviar("POST", url, { acao: "config", ...c });
  const endereco = link ? `${window.location.origin}/cadastro/${link.token}` : "";
  const mensagem = mensagemCadastro(d.prova.nome, endereco);

  async function copiar() {
    try {
      await navigator.clipboard.writeText(endereco);
      setCopiado(true);
      setTimeout(() => setCopiado(false), 2000);
    } catch {
      setErro("Não deu para copiar sozinho. Selecione o link e copie.");
    }
  }

  async function mostrarQr() {
    if (qr) return setQr("");
    setQr(await QRCode.toDataURL(endereco, { width: 600, margin: 2 }));
  }

  return (
    <div className="space-y-4">
      {erro && <p role="alert" className="text-red-400 text-sm">{erro}</p>}

      {!link ? (
        admin ? (
          <button onClick={() => enviar("POST", url, { acao: "criar" })} disabled={salvando} className={`${botao} bg-blue-600 hover:bg-blue-700`}>
            🔗 Criar link de cadastro
          </button>
        ) : (
          <p className="text-slate-400 text-sm">O escritório ainda não criou o link desta prova.</p>
        )
      ) : (
        <div className="rounded-xl border border-slate-700 bg-slate-800 p-4 space-y-3">
          {d.encerrado ? (
            <p className="text-amber-300 text-sm">Link encerrado: não aceita novos cadastros.</p>
          ) : (
            <p className="text-slate-300 text-sm">Aceita cadastros até o dia da prova ({d.prova.data}).</p>
          )}
          <p className="break-all font-mono text-xs text-slate-300 select-all">{endereco}</p>
          <div className="flex flex-wrap gap-2">
            <button onClick={copiar} className={`${botao} bg-slate-700 hover:bg-slate-600`}>
              {copiado ? "✓ Copiado" : "Copiar link"}
            </button>
            <a href={linkWhatsAppSemNumero(mensagem)} target="_blank" rel="noreferrer" className={`${botao} bg-green-600 hover:bg-green-700`}>
              Enviar pelo WhatsApp
            </a>
            <button onClick={mostrarQr} aria-expanded={!!qr} className={`${botao} bg-slate-700 hover:bg-slate-600`}>
              {qr ? "Esconder QR Code" : "QR Code"}
            </button>
          </div>
          {qr && (
            <div className="space-y-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={qr} alt="QR Code do link de cadastro" className="w-56 h-56 rounded-lg" />
              <a href={qr} download={`qr-staff-${d.prova.numero}.png`} className="text-sm text-blue-400 hover:text-blue-300">
                Baixar imagem
              </a>
            </div>
          )}

          {admin && (
            <div className="border-t border-slate-700 pt-3 space-y-3 text-sm">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={link.pedir_setor} disabled={salvando} onChange={(e) => config({ pedir_setor: e.target.checked })} />
                  Perguntar o setor
                </label>
                <label className="flex items-center gap-2">
                  <input type="checkbox" checked={link.pedir_pelotao} disabled={salvando} onChange={(e) => config({ pedir_pelotao: e.target.checked })} />
                  Perguntar o pelotão
                </label>
              </div>
              <div>
                <label htmlFor={`setores-${eventoId}`} className="block text-slate-400 mb-1">
                  Setores desta prova (separe por vírgula)
                </label>
                <div className="flex gap-2">
                  <input id={`setores-${eventoId}`} value={setores} onChange={(e) => setSetores(e.target.value)} className={`${campo} py-2`} />
                  <button
                    onClick={() => config({ setores: setores.split(",") })}
                    disabled={salvando || setores === link.setores.join(", ")}
                    className={`${botao} bg-blue-600 hover:bg-blue-700`}
                  >
                    Salvar
                  </button>
                </div>
              </div>
              <div>
                <p className="text-slate-400 mb-1">Técnicos que podem ver esta lista (com CPF)</p>
                {d.tecnicos.length === 0 ? (
                  <p className="text-slate-500">Nenhum técnico escalado nesta prova.</p>
                ) : (
                  <div className="flex flex-wrap gap-x-6 gap-y-2">
                    {d.tecnicos.map((t) => (
                      <label key={t.id} className="flex items-center gap-2">
                        <input
                          type="checkbox"
                          checked={!!t.liberado}
                          disabled={salvando}
                          onChange={(e) => enviar("POST", url, { acao: "tecnico", tecnico_id: t.id, liberado: e.target.checked })}
                        />
                        {t.nome}
                      </label>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex flex-wrap gap-4">
                <button onClick={() => config({ fechado: !link.fechado })} disabled={salvando} className="text-slate-300 hover:text-white underline">
                  {link.fechado ? "Reabrir cadastros" : "Encerrar cadastros"}
                </button>
                <button
                  onClick={() => {
                    if (confirm("Trocar o link? O link atual para de funcionar. Os cadastros já feitos continuam na lista.")) {
                      setQr("");
                      enviar("POST", url, { acao: "trocar" });
                    }
                  }}
                  disabled={salvando}
                  className="text-slate-300 hover:text-white underline"
                >
                  Trocar link
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {cadastros.length} {cadastros.length === 1 ? "pessoa cadastrada" : "pessoas cadastradas"} · {comQuem.size}{" "}
          {comQuem.size === 1 ? "celular em uso" : "celulares em uso"}
        </h3>
        <div className="flex gap-2">
          <button onClick={carregar} className={`${botao} bg-slate-700 hover:bg-slate-600`}>
            Atualizar
          </button>
          {admin && cadastros.length > 0 && (
            <a href={`${url}/excel`} className={`${botao} bg-slate-700 hover:bg-slate-600`}>
              📊 Excel
            </a>
          )}
        </div>
      </div>

      {cadastros.length > 0 && (
        <div className="overflow-x-auto rounded-xl border border-slate-700">
          <datalist id={`lista-setores-${eventoId}`}>
            {(link?.setores || []).map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
          <table className="w-full text-sm">
            <thead className="bg-slate-800 text-slate-400 text-left">
              <tr>
                {["Nome", "CPF", "Celular da Chronomax", "Setor", "Pelotão"].map((t) => (
                  <th key={t} className="px-3 py-2 font-medium">{t}</th>
                ))}
                {admin && <th className="px-3 py-2"><span className="sr-only">Ações</span></th>}
              </tr>
            </thead>
            <tbody>
              {cadastros.map((c) => (
                <tr key={c.id} className="border-t border-slate-700">
                  <td className="px-3 py-2 min-w-40">{c.nome}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{formatarCpf(c.cpf)}</td>
                  <td className="px-3 py-2 min-w-48">
                    <CelularDaPessoa
                      usos={c.usos}
                      comQuem={comQuem}
                      nome={c.nome}
                      salvando={salvando}
                      onDevolveu={() => enviar("PATCH", `${url}/${c.id}`, { devolveu: true })}
                    />
                  </td>
                  {(["setor", "pelotao"] as const).map((k) => (
                    <td key={k} className="px-3 py-2">
                      <input
                        key={c[k] ?? ""}
                        defaultValue={c[k] ?? ""}
                        maxLength={60}
                        list={k === "setor" ? `lista-setores-${eventoId}` : undefined}
                        aria-label={`${k === "setor" ? "Setor" : "Pelotão"} de ${c.nome}`}
                        onBlur={(e) => {
                          if (e.target.value.trim() !== (c[k] ?? "")) enviar("PATCH", `${url}/${c.id}`, { [k]: e.target.value });
                        }}
                        className={campo}
                      />
                    </td>
                  ))}
                  {admin && (
                    <td className="px-3 py-2">
                      <button
                        onClick={() => confirm(`Excluir o cadastro de ${c.nome}?`) && enviar("DELETE", `${url}/${c.id}`)}
                        disabled={salvando}
                        className="text-red-400 hover:text-red-300"
                      >
                        Excluir
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function CelularDaPessoa({
  usos,
  comQuem,
  nome,
  salvando,
  onDevolveu,
}: {
  usos: Uso[];
  comQuem: Map<string, string[]>;
  nome: string;
  salvando: boolean;
  onDevolveu: () => void;
}) {
  const atual = usos.find((u) => !u.devolvido_em);
  const anteriores = usos.filter((u) => u.devolvido_em);
  const outros = atual ? (comQuem.get(atual.celular) || []).filter((n) => n !== nome) : [];
  return (
    <div className="space-y-1">
      {atual ? (
        <p>
          <span className="font-mono font-semibold text-white">{atual.celular}</span>
          <span className="text-xs text-slate-400"> desde {quando(atual.pego_em)}</span>{" "}
          <button onClick={onDevolveu} disabled={salvando} className="text-xs text-blue-400 hover:text-blue-300 underline">
            Devolveu
          </button>
        </p>
      ) : (
        <p className="text-slate-400">Sem celular</p>
      )}
      {outros.length > 0 && <p className="text-xs text-amber-300">⚠ Também está com {outros.join(", ")}</p>}
      {anteriores.length > 0 && (
        <details className="text-xs text-slate-400">
          <summary className="cursor-pointer">Anteriores ({anteriores.length})</summary>
          <ul className="mt-1 space-y-0.5">
            {anteriores.map((u) => (
              <li key={u.id}>
                <span className="font-mono text-slate-300">{u.celular}</span>: {quando(u.pego_em)} até {quando(u.devolvido_em!)}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
