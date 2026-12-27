import { randomBytes } from "crypto";
import type { Transaction } from "@libsql/client";
import { dbAll, dbGet, dbRun, dbTransaction } from "./db";
import type { StaffSession } from "./staff-auth";
import {
  ERRO_APARELHO,
  MAX_CADASTROS_PROVA,
  SETORES_PADRAO,
  cpfValido,
  motivoFechado,
  normalizarSetores,
  numeroAparelho,
  validarCadastro,
} from "./cadastro-staff";

type LinhaLink = {
  evento_id: number;
  token: string;
  pedir_setor: number;
  pedir_pelotao: number;
  setores: string | null;
  fechado: number;
};

export type LinkCadastro = {
  evento_id: number;
  token: string;
  pedir_setor: boolean;
  pedir_pelotao: boolean;
  setores: string[];
  fechado: boolean;
};

const montar = (l: LinhaLink): LinkCadastro => ({
  evento_id: Number(l.evento_id),
  token: l.token,
  pedir_setor: !!l.pedir_setor,
  pedir_pelotao: !!l.pedir_pelotao,
  setores: normalizarSetores(l.setores),
  fechado: !!l.fechado,
});

const novoToken = () => randomBytes(12).toString("base64url");

export async function lerLink(eventoId: number): Promise<LinkCadastro | null> {
  const l = await dbGet<LinhaLink>("SELECT * FROM staff_cadastro_link WHERE evento_id = ?", eventoId);
  return l ? montar(l) : null;
}

/** Cria o link da prova (se já existe, mantém o mesmo). */
export async function criarLink(eventoId: number, usuario: string): Promise<void> {
  await dbRun(
    "INSERT OR IGNORE INTO staff_cadastro_link (evento_id, token, setores, criado_em, criado_por) VALUES (?, ?, ?, ?, ?)",
    eventoId,
    novoToken(),
    SETORES_PADRAO.join("\n"),
    new Date().toISOString(),
    usuario
  );
}

/** Troca o código: o link antigo para de funcionar; os cadastros já feitos ficam. */
export async function trocarLink(eventoId: number): Promise<void> {
  await dbRun("UPDATE staff_cadastro_link SET token = ? WHERE evento_id = ?", novoToken(), eventoId);
}

/** Escritório vê todas; técnico só se estiver escalado na prova E liberado pelo escritório. */
export async function podeVerCadastros(s: StaffSession, eventoId: number): Promise<boolean> {
  if (s.role === "admin") return true;
  if (!s.tecnicoId) return false;
  return !!(await dbGet(
    `SELECT 1 AS ok FROM staff_cadastro_tecnico c
       JOIN evento_tecnicos et ON et.evento_id = c.evento_id AND et.tecnico_id = c.tecnico_id
      WHERE c.evento_id = ? AND c.tecnico_id = ?`,
    eventoId,
    s.tecnicoId
  ));
}

export type FormularioPublico = {
  prova: { nome: string; data: string; cidade: string | null; uf: string | null };
  link: LinkCadastro;
  encerrado: string | null;
};

export async function formularioDoToken(token: string): Promise<FormularioPublico | null> {
  if (!token || token.length > 100) return null;
  const l = await dbGet<LinhaLink & { nome: string; data: string; cidade: string | null; uf: string | null }>(
    `SELECT l.*, v.nome, v.data, v.cidade, v.uf
       FROM staff_cadastro_link l JOIN eventos v ON v.id = l.evento_id WHERE l.token = ?`,
    token
  );
  if (!l) return null;
  return {
    prova: { nome: l.nome, data: l.data, cidade: l.cidade, uf: l.uf },
    link: montar(l),
    encerrado: motivoFechado(!!l.fechado, l.data),
  };
}

type Falha = { erro: string; status: number };

/** Entrega o aparelho à pessoa: o que estava com ela fica como devolvido agora. Mesmo aparelho = nada muda. */
async function entregarAparelho(tx: Transaction, eventoId: number, pessoaId: number, celular: string, agora: string) {
  const aberto = await tx.execute({
    sql: "SELECT 1 FROM staff_cadastro_celulares WHERE pessoa_id = ? AND celular = ? AND devolvido_em IS NULL",
    args: [pessoaId, celular],
  });
  if (aberto.rows.length > 0) return;
  await tx.execute({
    sql: "UPDATE staff_cadastro_celulares SET devolvido_em = ? WHERE pessoa_id = ? AND devolvido_em IS NULL",
    args: [agora, pessoaId],
  });
  await tx.execute({
    sql: "INSERT INTO staff_cadastro_celulares (evento_id, pessoa_id, celular, pego_em) VALUES (?, ?, ?, ?)",
    args: [eventoId, pessoaId, celular, agora],
  });
}

/**
 * Pedidos do formulário público:
 * - consultar { cpf }: só diz se o CPF já tem cadastro na prova (nunca devolve dados da pessoa);
 * - trocar { cpf, celular }: quem já tem cadastro pegou outro aparelho;
 * - cadastrar { nome, cpf, celular, setor?, pelotao? }: primeira vez.
 */
export async function pedidoPeloLink(
  token: string,
  corpo: Record<string, unknown>
): Promise<Falha | { ok: true; cadastrado: boolean }> {
  const f = await formularioDoToken(token);
  if (!f) return { erro: "Link inválido. Peça um novo link para o responsável.", status: 404 };
  if (f.encerrado) return { erro: f.encerrado, status: 410 };
  const eventoId = f.link.evento_id;
  const cpf = cpfValido(corpo.cpf);
  if (!cpf) return { erro: "CPF inválido. Confira os números.", status: 400 };
  const pessoa = await dbGet<{ id: number }>("SELECT id FROM staff_cadastro_pessoas WHERE evento_id = ? AND cpf = ?", eventoId, cpf);
  const agora = new Date().toISOString();

  if (corpo.acao === "consultar") return { ok: true, cadastrado: !!pessoa };

  if (corpo.acao === "trocar") {
    if (!pessoa) return { erro: "Este CPF ainda não tem cadastro nesta prova.", status: 404 };
    const celular = numeroAparelho(corpo.celular);
    if (!celular) return { erro: ERRO_APARELHO, status: 400 };
    await dbTransaction((tx) => entregarAparelho(tx, eventoId, Number(pessoa.id), celular, agora));
    return { ok: true, cadastrado: true };
  }

  if (corpo.acao !== "cadastrar") return { erro: "Pedido inválido.", status: 400 };
  const jaTem: Falha = { erro: "Este CPF já tem cadastro. Volte e digite só o número do novo celular.", status: 409 };
  if (pessoa) return jaTem;
  const v = validarCadastro(corpo, f.link);
  if ("erro" in v) return { erro: v.erro, status: 400 };
  const total = await dbGet<{ n: number }>("SELECT COUNT(*) AS n FROM staff_cadastro_pessoas WHERE evento_id = ?", eventoId);
  if (Number(total?.n) >= MAX_CADASTROS_PROVA) {
    return { erro: "O limite de cadastros desta prova foi atingido. Fale com o responsável.", status: 429 };
  }
  const d = v.dados;
  const criou = await dbTransaction(async (tx) => {
    const r = await tx.execute({
      sql: `INSERT INTO staff_cadastro_pessoas (evento_id, nome, cpf, setor, pelotao, criado_em) VALUES (?, ?, ?, ?, ?, ?)
            ON CONFLICT (evento_id, cpf) DO NOTHING`,
      args: [eventoId, d.nome, d.cpf, d.setor, d.pelotao, agora],
    });
    if (r.rowsAffected === 0) return false; // enviado duas vezes ao mesmo tempo
    await entregarAparelho(tx, eventoId, Number(r.lastInsertRowid), d.celular, agora);
    return true;
  });
  return criou ? { ok: true, cadastrado: true } : jaTem;
}

export type Uso = { id: number; pessoa_id: number; celular: string; pego_em: string; devolvido_em: string | null };
export type Pessoa = {
  id: number;
  nome: string;
  cpf: string;
  setor: string | null;
  pelotao: string | null;
  criado_em: string;
  usos: Uso[];
};

/** Pessoas da prova com os aparelhos que pegaram (o mais recente primeiro). */
export async function listarPessoas(eventoId: number): Promise<Pessoa[]> {
  const [pessoas, usos] = await Promise.all([
    dbAll<Omit<Pessoa, "usos">>(
      "SELECT id, nome, cpf, setor, pelotao, criado_em FROM staff_cadastro_pessoas WHERE evento_id = ? ORDER BY nome COLLATE NOCASE",
      eventoId
    ),
    dbAll<Uso>(
      "SELECT id, pessoa_id, celular, pego_em, devolvido_em FROM staff_cadastro_celulares WHERE evento_id = ? ORDER BY id DESC",
      eventoId
    ),
  ]);
  return pessoas.map((p) => ({ ...p, usos: usos.filter((u) => u.pessoa_id === p.id) }));
}
