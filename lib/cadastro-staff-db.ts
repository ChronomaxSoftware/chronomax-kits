import { randomBytes } from "crypto";
import { dbGet, dbRun } from "./db";
import type { StaffSession } from "./staff-auth";
import { MAX_CADASTROS_PROVA, SETORES_PADRAO, motivoFechado, normalizarSetores, validarCadastro } from "./cadastro-staff";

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

/** Grava o cadastro vindo do formulário público. Devolve o erro (com o status HTTP) ou null se gravou. */
export async function cadastrarPeloLink(
  token: string,
  corpo: Record<string, unknown>
): Promise<{ erro: string; status: number } | null> {
  const f = await formularioDoToken(token);
  if (!f) return { erro: "Link inválido. Peça um novo link para o responsável.", status: 404 };
  if (f.encerrado) return { erro: f.encerrado, status: 410 };
  const v = validarCadastro(corpo, f.link);
  if ("erro" in v) return { erro: v.erro, status: 400 };

  const total = await dbGet<{ n: number }>("SELECT COUNT(*) AS n FROM staff_cadastros WHERE evento_id = ?", f.link.evento_id);
  if (Number(total?.n) >= MAX_CADASTROS_PROVA) {
    return { erro: "O limite de cadastros desta prova foi atingido. Fale com o responsável.", status: 429 };
  }
  const d = v.dados;
  const r = await dbRun(
    `INSERT INTO staff_cadastros (evento_id, nome, cpf, celular, setor, pelotao, criado_em) VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT (evento_id, cpf) DO NOTHING`,
    f.link.evento_id,
    d.nome,
    d.cpf,
    d.celular,
    d.setor,
    d.pelotao,
    new Date().toISOString()
  );
  if (r.changes === 0) {
    return { erro: "Este CPF já está cadastrado nesta prova. Para corrigir algum dado, fale com o responsável.", status: 409 };
  }
  return null;
}
