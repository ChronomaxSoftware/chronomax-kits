/**
 * Rastreio dos celulares — acesso ao banco (só servidor: usa crypto).
 * Pareamento: o escritório gera um código (8 letras, 48 h) para o patrimônio; o app troca
 * esse código por um token permanente. Banco guarda só o hash do código e do token.
 */

import { createHash, pbkdf2, randomBytes } from "crypto";
import { promisify } from "util";
import { dbAll, dbBatch, dbGet, dbRun } from "./db";
import {
  DIAS_GUARDAR_HISTORICO,
  HORAS_SUMIDO,
  codigoValido,
  gerarCodigo,
  normalizarCodigo,
  textoAlertaSumido,
  validarSenhaAparelho,
  type Diag,
  type Ponto,
} from "./rastreio";

export function hashSegredo(s: string): string {
  return createHash("sha256").update(s).digest("hex");
}

export class ErroRastreio extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

/** Gera (ou troca) o código de pareamento do patrimônio. O token antigo deixa de valer. */
export async function gerarCodigoPareamento(equipamentoId: number): Promise<{ codigo: string; patrimonio: string }> {
  const eq = await dbGet<{ id: number; patrimonio: string; tipo: string }>(
    "SELECT id, patrimonio, tipo FROM equipamentos WHERE id = ?",
    equipamentoId
  );
  if (!eq) throw new ErroRastreio("Patrimônio não encontrado", 404);
  if (eq.tipo !== "Celular") throw new ErroRastreio("O rastreio é só para celulares");
  const codigo = gerarCodigo((n) => randomBytes(n));
  const agora = new Date().toISOString();
  await dbRun(
    `INSERT INTO rastreio_aparelhos (equipamento_id, codigo_hash, codigo_criado_em, token_hash, ativado_em)
     VALUES (?, ?, ?, NULL, NULL)
     ON CONFLICT(equipamento_id) DO UPDATE SET codigo_hash = excluded.codigo_hash,
       codigo_criado_em = excluded.codigo_criado_em, token_hash = NULL, ativado_em = NULL`,
    eq.id,
    hashSegredo(codigo),
    agora
  );
  return { codigo, patrimonio: eq.patrimonio };
}

/** Vários códigos de uma vez. Quem já está com o app ativo é ignorado (não perde o pareamento). */
export async function gerarCodigosPareamento(ids: number[]): Promise<{ codigo: string; patrimonio: string }[]> {
  if (ids.length === 0) return [];
  const eqs = await dbAll<{ id: number; patrimonio: string }>(
    `SELECT e.id, e.patrimonio FROM equipamentos e LEFT JOIN rastreio_aparelhos r ON r.equipamento_id = e.id
      WHERE e.id IN (${ids.map(() => "?").join(",")}) AND e.tipo = 'Celular' AND r.ativado_em IS NULL`,
    ...ids
  );
  const agora = new Date().toISOString();
  const lista = eqs.map((e) => ({ ...e, codigo: gerarCodigo((n) => randomBytes(n)) }));
  await dbBatch(
    lista.map((e) => ({
      sql: `INSERT INTO rastreio_aparelhos (equipamento_id, codigo_hash, codigo_criado_em) VALUES (?, ?, ?)
            ON CONFLICT(equipamento_id) DO UPDATE SET codigo_hash = excluded.codigo_hash, codigo_criado_em = excluded.codigo_criado_em
            WHERE ativado_em IS NULL`,
      args: [e.id, hashSegredo(e.codigo), agora],
    }))
  );
  return lista.map(({ codigo, patrimonio }) => ({ codigo, patrimonio }));
}

/** Para de rastrear (apaga pareamento e histórico). */
export async function removerRastreio(equipamentoId: number): Promise<void> {
  await dbBatch([
    { sql: "DELETE FROM rastreio_pontos WHERE equipamento_id = ?", args: [equipamentoId] },
    { sql: "DELETE FROM rastreio_aparelhos WHERE equipamento_id = ?", args: [equipamentoId] },
  ]);
}

// ── Senha de administrador dos celulares (app 1.2+) ──
// O Kits guarda só o hash (PBKDF2) e manda para os celulares pareados, que conferem a senha sem internet.

const CHAVE_SENHA = "rastreio_senha_admin";
const ITERACOES_SENHA = 150_000;

export type SenhaAparelho = { sal: string; iter: number; hash: string; em: string; por: string };

export async function lerSenhaAparelho(): Promise<SenhaAparelho | null> {
  const r = await dbGet<{ valor: string }>("SELECT valor FROM settings WHERE chave = ?", CHAVE_SENHA);
  try {
    return r ? (JSON.parse(r.valor) as SenhaAparelho) : null;
  } catch {
    return null;
  }
}

export async function definirSenhaAparelho(senha: unknown, por: string): Promise<void> {
  const erro = validarSenhaAparelho(senha);
  if (erro) throw new ErroRastreio(erro);
  const sal = randomBytes(16);
  const hash = await promisify(pbkdf2)(String(senha), sal, ITERACOES_SENHA, 32, "sha256");
  const valor: SenhaAparelho = {
    sal: sal.toString("hex"),
    iter: ITERACOES_SENHA,
    hash: hash.toString("hex"),
    em: new Date().toISOString(),
    por,
  };
  await dbRun("INSERT OR REPLACE INTO settings (chave, valor) VALUES (?, ?)", CHAVE_SENHA, JSON.stringify(valor));
}

/** O que vai para o app conferir a senha (sem quem/quando). */
export async function senhaParaApp(): Promise<{ sal: string; iter: number; hash: string } | null> {
  const s = await lerSenhaAparelho();
  return s ? { sal: s.sal, iter: s.iter, hash: s.hash } : null;
}

/** App: patrimônio + código → token permanente (mostrado só uma vez, guardado no celular). */
export async function ativarAparelho(
  patrimonio: unknown,
  codigo: unknown,
  modelo: unknown,
  versao: unknown
): Promise<{ token: string; patrimonio: string }> {
  const pat = String(patrimonio ?? "").trim();
  const cod = normalizarCodigo(codigo);
  if (!pat || cod.length !== 8) throw new ErroRastreio("Informe o patrimônio e o código de 8 letras");
  const a = await dbGet<{ equipamento_id: number; patrimonio: string; codigo_hash: string | null; codigo_criado_em: string | null }>(
    `SELECT r.equipamento_id, e.patrimonio, r.codigo_hash, r.codigo_criado_em
     FROM rastreio_aparelhos r JOIN equipamentos e ON e.id = r.equipamento_id
     WHERE e.patrimonio = ? COLLATE NOCASE`,
    pat
  );
  if (!a || !a.codigo_hash || a.codigo_hash !== hashSegredo(cod)) {
    throw new ErroRastreio("Patrimônio ou código não confere. Gere um código novo no Kits → 📍 Rastreio.", 403);
  }
  if (!codigoValido(a.codigo_criado_em)) throw new ErroRastreio("Código vencido (vale 48 h). Gere outro no Kits.", 403);
  const token = randomBytes(32).toString("hex");
  const agora = new Date().toISOString();
  await dbRun(
    `UPDATE rastreio_aparelhos SET token_hash = ?, ativado_em = ?, codigo_hash = NULL, codigo_criado_em = NULL,
       modelo = ?, versao_app = ?, ultimo_sinal_em = ?, ultimo_tipo = 'ativado'
     WHERE equipamento_id = ?`,
    hashSegredo(token),
    agora,
    String(modelo ?? "").slice(0, 80) || null,
    String(versao ?? "").slice(0, 20) || null,
    agora,
    a.equipamento_id
  );
  return { token, patrimonio: a.patrimonio };
}

/** Token do cabeçalho Authorization → equipamento, ou null. */
export async function aparelhoDoToken(token: string | null | undefined): Promise<number | null> {
  const t = String(token ?? "").trim();
  if (t.length < 32) return null;
  const r = await dbGet<{ equipamento_id: number }>(
    "SELECT equipamento_id FROM rastreio_aparelhos WHERE token_hash = ?",
    hashSegredo(t)
  );
  return r ? Number(r.equipamento_id) : null;
}

/** Grava os pontos e atualiza a "última posição" do aparelho. */
export async function registrarPontos(
  equipamentoId: number,
  pontos: Ponto[],
  versao?: unknown,
  diag?: Diag | null
): Promise<number> {
  const agora = new Date().toISOString();
  const stmts: { sql: string; args: unknown[] }[] = pontos.map((p) => ({
    sql: `INSERT INTO rastreio_pontos (equipamento_id, tipo, em, lat, lng, precisao, bateria, carregando, recebido_em)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [equipamentoId, p.tipo, p.em, p.lat, p.lng, p.precisao, p.bateria, p.carregando, agora],
  }));
  const ultimo = pontos[pontos.length - 1];
  const comPos = [...pontos].reverse().find((p) => p.lat !== null);
  const ligou = [...pontos].reverse().find((p) => p.tipo === "ligou");
  const desligou = [...pontos].reverse().find((p) => p.tipo === "desligou");
  // "Último sinal" = quando o Kits ouviu o aparelho (agora). Tipo/bateria seguem o ponto mais
  // recente: um lote atrasado (ficou sem internet) não volta esses dados nem a posição para trás.
  const novo = ultimo ? `(ultimo_ponto_em IS NULL OR ? >= ultimo_ponto_em)` : "0";
  const argNovo = ultimo ? [ultimo.em] : [];
  stmts.push({
    sql: `UPDATE rastreio_aparelhos SET
            ultimo_sinal_em = ?,
            ultimo_tipo = CASE WHEN ${novo} THEN ? ELSE ultimo_tipo END,
            bateria = CASE WHEN ${novo} THEN COALESCE(?, bateria) ELSE bateria END,
            carregando = CASE WHEN ${novo} THEN COALESCE(?, carregando) ELSE carregando END,
            ultimo_ponto_em = CASE WHEN ${novo} THEN ? ELSE ultimo_ponto_em END,
            ultimo_ligou_em = CASE WHEN ? IS NOT NULL AND (ultimo_ligou_em IS NULL OR ? > ultimo_ligou_em) THEN ? ELSE ultimo_ligou_em END,
            ultimo_desligou_em = CASE WHEN ? IS NOT NULL AND (ultimo_desligou_em IS NULL OR ? > ultimo_desligou_em) THEN ? ELSE ultimo_desligou_em END,
            versao_app = COALESCE(?, versao_app)
          WHERE equipamento_id = ?`,
    args: [
      agora,
      ...argNovo, ultimo?.tipo ?? null,
      ...argNovo, ultimo?.bateria ?? null,
      ...argNovo, ultimo?.carregando ?? null,
      ...argNovo, ultimo?.em ?? null,
      ligou?.em ?? null, ligou?.em ?? null, ligou?.em ?? null,
      desligou?.em ?? null, desligou?.em ?? null, desligou?.em ?? null,
      versao ? String(versao).slice(0, 20) : null,
      equipamentoId,
    ],
  });
  if (diag) {
    stmts.push({
      sql: "UPDATE rastreio_aparelhos SET diag = ?, diag_em = ? WHERE equipamento_id = ?",
      args: [JSON.stringify(diag), agora, equipamentoId],
    });
  }
  if (comPos) {
    stmts.push({
      sql: `UPDATE rastreio_aparelhos SET lat = ?, lng = ?, precisao = ?, posicao_em = ?
            WHERE equipamento_id = ? AND (posicao_em IS NULL OR ? > posicao_em)`,
      args: [comPos.lat, comPos.lng, comPos.precisao, comPos.em, equipamentoId, comPos.em],
    });
  }
  // Limpeza do histórico antigo (de vez em quando, para não pesar em todo envio)
  if (Math.random() < 0.02) {
    const corte = new Date(Date.now() - DIAS_GUARDAR_HISTORICO * 86400_000).toISOString();
    stmts.push({ sql: "DELETE FROM rastreio_pontos WHERE em < ?", args: [corte] });
  }
  await dbBatch(stmts);
  return pontos.length;
}

export type LinhaRastreio = {
  id: number;
  patrimonio: string;
  alugado: number | null;
  locadora: string | null;
  devolver_ate: string | null;
  numero_chip: string | null;
  operadora: string | null;
  status: string;
  base_nome: string | null;
  base_uf: string | null;
  evento_id: number | null;
  evento_numero: string | null;
  evento_nome: string | null;
  evento_data: string | null;
  evento_uf: string | null;
  com_tecnico: string | null;
  tecnicos_prova: string | null;
  codigo_hash: string | null;
  codigo_criado_em: string | null;
  ativado_em: string | null;
  modelo: string | null;
  versao_app: string | null;
  ultimo_sinal_em: string | null;
  ultimo_tipo: string | null;
  diag: string | null;
  diag_em: string | null;
  ultimo_ligou_em: string | null;
  ultimo_desligou_em: string | null;
  lat: number | null;
  lng: number | null;
  precisao: number | null;
  posicao_em: string | null;
  bateria: number | null;
  carregando: number | null;
};

/** Todos os celulares do Inventário, com o rastreio (se tiver) e onde/com quem estão. */
export async function listarRastreio(): Promise<LinhaRastreio[]> {
  const rows = await dbAll<LinhaRastreio>(
    `SELECT e.id, e.patrimonio, e.alugado, e.locadora, e.devolver_ate, e.numero_chip, e.operadora, e.status,
            b.nome AS base_nome, b.uf AS base_uf,
            v.id AS evento_id, v.numero AS evento_numero, v.nome AS evento_nome, v.data AS evento_data, v.uf AS evento_uf,
            (SELECT t.nome FROM staff_celular_tecnico sct JOIN tecnicos t ON t.id = sct.tecnico_id
              WHERE sct.evento_id = e.evento_id AND sct.equipamento_id = e.id) AS com_tecnico,
            (SELECT GROUP_CONCAT(t.nome, ', ') FROM evento_tecnicos et JOIN tecnicos t ON t.id = et.tecnico_id
              WHERE et.evento_id = e.evento_id) AS tecnicos_prova,
            r.codigo_hash, r.codigo_criado_em, r.ativado_em, r.modelo, r.versao_app, r.ultimo_sinal_em, r.ultimo_tipo, r.diag, r.diag_em,
            r.ultimo_ligou_em, r.ultimo_desligou_em, r.lat, r.lng, r.precisao, r.posicao_em, r.bateria, r.carregando
     FROM equipamentos e
     LEFT JOIN rastreio_aparelhos r ON r.equipamento_id = e.id
     LEFT JOIN bases b ON b.id = e.base_id
     LEFT JOIN eventos v ON v.id = e.evento_id
     WHERE e.tipo = 'Celular'
     ORDER BY e.patrimonio COLLATE NOCASE`
  );
  // O código não sai do servidor: só "tem código pendente"
  return rows.map((r) => ({ ...r, codigo_hash: r.codigo_hash ? "1" : null }));
}

export async function historicoAparelho(equipamentoId: number, limite = 200) {
  return dbAll<{ tipo: string; em: string; lat: number | null; lng: number | null; precisao: number | null; bateria: number | null; carregando: number | null }>(
    `SELECT tipo, em, lat, lng, precisao, bateria, carregando FROM rastreio_pontos
     WHERE equipamento_id = ? ORDER BY em DESC LIMIT ?`,
    equipamentoId,
    limite
  );
}

/**
 * Alerta no sino: celular alocado/em campo numa prova sem sinal há 24 h ou mais.
 * Um alerta por sumiço (a chave leva o último sinal; se voltar e sumir de novo, alerta de novo).
 */
export async function gerarAlertasRastreio(agora: Date = new Date()): Promise<void> {
  const corte = new Date(agora.getTime() - HORAS_SUMIDO * 3600_000).toISOString();
  const sumidos = await dbAll<{
    id: number; patrimonio: string; ultimo_sinal_em: string; evento_id: number | null;
    evento_numero: string | null; evento_nome: string | null; lat: number | null; lng: number | null;
  }>(
    `SELECT e.id, e.patrimonio, r.ultimo_sinal_em, v.id AS evento_id, v.numero AS evento_numero, v.nome AS evento_nome, r.lat, r.lng
     FROM rastreio_aparelhos r JOIN equipamentos e ON e.id = r.equipamento_id
     LEFT JOIN eventos v ON v.id = e.evento_id
     WHERE r.ativado_em IS NOT NULL AND r.ultimo_sinal_em < ? AND e.status IN ('alocado', 'em_campo')`,
    corte
  );
  if (sumidos.length === 0) return;
  const ja = new Set(
    (await dbAll<{ chave: string }>("SELECT chave FROM alertas WHERE chave LIKE 'rastreio:%'")).map((r) => r.chave)
  );
  for (const s of sumidos) {
    const chave = `rastreio:${s.id}:${s.ultimo_sinal_em}`;
    if (ja.has(chave)) continue;
    await dbRun(
      "INSERT INTO alertas (tipo, evento_id, mensagem, criado_em, chave) VALUES ('rastreio', ?, ?, ?, ?)",
      s.evento_id,
      textoAlertaSumido(s, agora),
      agora.toISOString(),
      chave
    );
  }
}
