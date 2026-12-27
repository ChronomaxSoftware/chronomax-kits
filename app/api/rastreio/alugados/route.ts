import { NextRequest, NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { getSession } from "@/lib/session";
import { ErroEquipamento } from "@/lib/equipamentos-db";
import { ehErroPatrimonioDuplicado, idOuNull } from "@/lib/equipamentos";
import { registrarAuditoria } from "@/lib/staff-audit";
import { lerIds, validarLoteAlugados } from "@/lib/alugados";
import { cadastrarAlugados, codigosAlugados, devolverAlugados, listarDevolvidos } from "@/lib/alugados-db";

const erro = (m: string, status = 400) => NextResponse.json({ error: m }, { status });

async function escritorio() {
  const s = await getSession();
  return s.isLoggedIn && s.role === "admin" ? s.name || s.username || "?" : null;
}

// GET /api/rastreio/alugados — registro dos que já foram devolvidos
export async function GET() {
  await initDB();
  if (!(await escritorio())) return erro("Não autorizado", 401);
  return NextResponse.json(await listarDevolvidos());
}

// POST /api/rastreio/alugados — só escritório
//  { acao: "cadastrar", de, ate, locadora?, devolver_ate?, base_id? } | { acao: "codigos" } | { acao: "devolver", ids }
export async function POST(req: NextRequest) {
  await initDB();
  const usuario = await escritorio();
  if (!usuario) return erro("Não autorizado", 401);
  const b = (await req.json().catch(() => null)) || {};
  try {
    if (b.acao === "cadastrar") {
      const v = validarLoteAlugados(b);
      if ("erro" in v) return erro(v.erro);
      const ids = await cadastrarAlugados(v.dados, idOuNull(b.base_id), usuario);
      await registrarAuditoria(req, usuario, "Cadastrou celulares alugados", `${v.dados.numeros[0]} a ${v.dados.numeros.at(-1)}`);
      return NextResponse.json({ cadastrados: ids.length }, { status: 201 });
    }
    if (b.acao === "codigos") return NextResponse.json({ codigos: await codigosAlugados() });
    if (b.acao === "devolver") {
      const ids = lerIds(b.ids);
      if (!ids) return erro("Escolha os celulares");
      const devolvidos = await devolverAlugados(ids, usuario);
      await registrarAuditoria(req, usuario, "Devolveu celulares alugados", `${devolvidos} celular(es)`);
      return NextResponse.json({ devolvidos });
    }
    return erro("Ação inválida");
  } catch (e) {
    if (e instanceof ErroEquipamento) return erro(e.message, e.status);
    if (ehErroPatrimonioDuplicado(e)) return erro("Um desses números acabou de ser cadastrado. Nenhum foi criado.", 409);
    throw e;
  }
}
