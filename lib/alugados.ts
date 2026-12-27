/**
 * Celulares alugados no Inventário/Rastreio: cadastro em lote (1 a 20), códigos do app de uma
 * vez e devolução para a locadora. Só regras — o banco fica em lib/alugados-db.ts.
 */

export const MAX_LOTE_ALUGADOS = 100;

export type LoteAlugados = { numeros: string[]; locadora: string | null; devolver_ate: string | null };

const inteiro = (v: unknown) => {
  const n = typeof v === "number" ? v : /^\d+$/.test(String(v ?? "").trim()) ? Number(v) : NaN;
  return Number.isInteger(n) && n > 0 && n <= 99_999 ? n : null;
};

/** Data do campo type=date (AAAA-MM-DD) que existe de verdade; senão null. */
export function dataIso(v: unknown): string | null {
  const s = String(v ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(`${s}T00:00:00Z`);
  return !isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

export function validarLoteAlugados(b: Record<string, unknown>): { dados: LoteAlugados } | { erro: string } {
  const de = inteiro(b.de);
  const ate = inteiro(b.ate);
  if (!de || !ate) return { erro: "Informe o primeiro e o último número" };
  if (ate < de) return { erro: "O último número precisa ser maior que o primeiro" };
  if (ate - de + 1 > MAX_LOTE_ALUGADOS) return { erro: `Cadastre no máximo ${MAX_LOTE_ALUGADOS} por vez` };
  const devolver_ate = b.devolver_ate ? dataIso(b.devolver_ate) : null;
  if (b.devolver_ate && !devolver_ate) return { erro: "Data de devolução inválida" };
  return {
    dados: {
      numeros: Array.from({ length: ate - de + 1 }, (_, i) => String(de + i)),
      locadora: String(b.locadora ?? "").trim().slice(0, 80) || null,
      devolver_ate,
    },
  };
}

/** Lista de ids sem repetir; null se vier algo inválido. */
export function lerIds(v: unknown): number[] | null {
  if (!Array.isArray(v) || v.length === 0 || v.length > MAX_LOTE_ALUGADOS) return null;
  if (v.some((n) => !Number.isInteger(n) || n <= 0)) return null;
  return [...new Set(v as number[])];
}

export type SituacaoAlugado = { patrimonio: string; alugado: number | null; evento_id: number | null; status: string; diag: string | null };

/** Por que este celular ainda não pode ser devolvido (null = pode). */
export function impedimentoDevolucao(c: SituacaoAlugado): string | null {
  if (!c.alugado) return `${c.patrimonio}: não é alugado`;
  if (c.status === "em_campo") return `${c.patrimonio}: está em campo (registre o retorno)`;
  if (c.evento_id != null) return `${c.patrimonio}: está separado para uma prova (libere no Inventário)`;
  let dono = false;
  try {
    dono = !!c.diag && JSON.parse(c.diag).dono === true;
  } catch {
    /* diagnóstico ilegível: não impede */
  }
  if (dono) return `${c.patrimonio}: ainda está com a trava (no app: Área do administrador → Remover o app de vez)`;
  return null;
}

/** Ordem de patrimônio com número no meio: 2 antes de 10. */
export const ordemPatrimonio = (a: string, b: string) => a.localeCompare(b, "pt-BR", { numeric: true, sensitivity: "base" });

/** "2027-01-15" → "15/01/2027" */
export const dataCurta = (iso: string) => iso.split("-").reverse().join("/");
