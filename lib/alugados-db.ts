import { dbAll, dbTransaction } from "./db";
import { ErroEquipamento, garantirBase, registrarCadastro } from "./equipamentos-db";
import { impedimentoDevolucao, ordemPatrimonio, type LoteAlugados, type SituacaoAlugado } from "./alugados";
import { gerarCodigosPareamento } from "./rastreio-db";

const marcas = (l: unknown[]) => l.map(() => "?").join(",");

/** Cadastra o lote no Inventário (tudo ou nada). Devolve os ids criados. */
export async function cadastrarAlugados(lote: LoteAlugados, baseId: number | null, usuario: string | null): Promise<number[]> {
  return dbTransaction(async (tx) => {
    await garantirBase(tx, baseId);
    const ja = await tx.execute({
      sql: `SELECT patrimonio FROM equipamentos WHERE patrimonio IN (${marcas(lote.numeros)})`,
      args: lote.numeros,
    });
    if (ja.rows.length > 0) {
      const lista = ja.rows.map((r) => String(r.patrimonio)).sort(ordemPatrimonio).join(", ");
      throw new ErroEquipamento(`Já existe no Inventário: ${lista}. Nenhum foi cadastrado; use outros números.`, 409);
    }
    const ids: number[] = [];
    for (const n of lote.numeros) {
      const r = await tx.execute({
        sql: `INSERT INTO equipamentos (tipo, patrimonio, base_id, status, alugado, locadora, devolver_ate)
              VALUES ('Celular', ?, ?, 'disponivel', 1, ?, ?)`,
        args: [n, baseId, lote.locadora, lote.devolver_ate],
      });
      const id = Number(r.lastInsertRowid);
      await registrarCadastro(tx, id, usuario, "disponivel");
      ids.push(id);
    }
    return ids;
  });
}

/** Códigos do app para os alugados que ainda não ativaram (os ativos não são tocados). */
export async function codigosAlugados(): Promise<{ patrimonio: string; codigo: string }[]> {
  const pend = await dbAll<{ id: number }>(
    `SELECT e.id FROM equipamentos e LEFT JOIN rastreio_aparelhos r ON r.equipamento_id = e.id
      WHERE e.alugado = 1 AND e.tipo = 'Celular' AND r.ativado_em IS NULL`
  );
  const codigos = await gerarCodigosPareamento(pend.map((p) => Number(p.id)));
  return codigos.sort((a, b) => ordemPatrimonio(a.patrimonio, b.patrimonio));
}

/** Devolve para a locadora (tudo ou nada): sai do Inventário e do Rastreio e fica o registro. */
export async function devolverAlugados(ids: number[], usuario: string | null): Promise<number> {
  return dbTransaction(async (tx) => {
    const r = await tx.execute({
      sql: `SELECT e.id, e.patrimonio, e.alugado, e.evento_id, e.status, r.diag
              FROM equipamentos e LEFT JOIN rastreio_aparelhos r ON r.equipamento_id = e.id
             WHERE e.id IN (${marcas(ids)})`,
      args: ids,
    });
    if (r.rows.length !== ids.length) throw new ErroEquipamento("Algum celular não existe mais. Atualize a página.", 404);
    const problemas = (r.rows as unknown as SituacaoAlugado[]).map(impedimentoDevolucao).filter(Boolean);
    if (problemas.length > 0) throw new ErroEquipamento(`Nada foi devolvido. ${problemas.join("; ")}.`, 409);
    await tx.execute({
      sql: `INSERT INTO alugados_devolvidos (patrimonio, tipo, numero_serie, modelo, locadora, devolver_ate, cadastrado_em, devolvido_em, devolvido_por)
            SELECT e.patrimonio, e.tipo, e.numero_serie, r.modelo, e.locadora, e.devolver_ate, e.created_at, ?, ?
              FROM equipamentos e LEFT JOIN rastreio_aparelhos r ON r.equipamento_id = e.id
             WHERE e.id IN (${marcas(ids)}) ORDER BY CAST(e.patrimonio AS INTEGER), e.patrimonio`,
      args: [new Date().toISOString(), usuario, ...ids],
    });
    // Sem o pareamento o app recebe 401 e para de mandar posição. Turso não força FK: apaga à mão.
    for (const t of ["rastreio_pontos", "rastreio_aparelhos", "equipamento_historico"]) {
      await tx.execute({ sql: `DELETE FROM ${t} WHERE equipamento_id IN (${marcas(ids)})`, args: ids });
    }
    await tx.execute({ sql: `DELETE FROM equipamentos WHERE id IN (${marcas(ids)})`, args: ids });
    return ids.length;
  });
}

export type Devolvido = {
  id: number;
  patrimonio: string;
  numero_serie: string | null;
  modelo: string | null;
  locadora: string | null;
  devolvido_em: string;
  devolvido_por: string | null;
};

export async function listarDevolvidos(): Promise<Devolvido[]> {
  return dbAll<Devolvido>(
    "SELECT id, patrimonio, numero_serie, modelo, locadora, devolvido_em, devolvido_por FROM alugados_devolvidos ORDER BY devolvido_em DESC, id LIMIT 200"
  );
}
