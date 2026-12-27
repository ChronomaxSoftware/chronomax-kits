import { NextRequest, NextResponse } from "next/server";
import { dbAll, dbGet, dbRun, initDB } from "@/lib/db";
import { getStaffSession } from "@/lib/staff-auth";
import { registrarAuditoria } from "@/lib/staff-audit";
import { motivoFechado, normalizarSetores } from "@/lib/cadastro-staff";
import { criarLink, lerLink, podeVerCadastros, trocarLink } from "@/lib/cadastro-staff-db";

type Ctx = { params: Promise<{ id: string }> };
type Prova = { id: number; numero: string; nome: string; data: string };

const lerProva = (id: number) => dbGet<Prova>("SELECT id, numero, nome, data FROM eventos WHERE id = ?", id);

// GET /api/staff/cadastros/[id] — link, configuração e lista (escritório ou técnico liberado)
export async function GET(_req: NextRequest, { params }: Ctx) {
  await initDB();
  const s = await getStaffSession();
  if (!s) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const id = Number((await params).id);
  if (!(await podeVerCadastros(s, id))) {
    return NextResponse.json({ error: "Você não foi liberado para ver os cadastros desta prova" }, { status: 403 });
  }
  const prova = await lerProva(id);
  if (!prova) return NextResponse.json({ error: "Prova não encontrada" }, { status: 404 });

  const [link, cadastros, tecnicos] = await Promise.all([
    lerLink(id),
    dbAll(
      "SELECT id, nome, cpf, celular, setor, pelotao, criado_em FROM staff_cadastros WHERE evento_id = ? ORDER BY nome COLLATE NOCASE",
      id
    ),
    s.role === "admin"
      ? dbAll(
          `SELECT t.id, t.nome, (c.tecnico_id IS NOT NULL) AS liberado
             FROM evento_tecnicos et JOIN tecnicos t ON t.id = et.tecnico_id
             LEFT JOIN staff_cadastro_tecnico c ON c.evento_id = et.evento_id AND c.tecnico_id = et.tecnico_id
            WHERE et.evento_id = ? AND t.ativo = 1 ORDER BY t.nome`,
          id
        )
      : [],
  ]);
  return NextResponse.json({
    prova,
    link,
    encerrado: link ? motivoFechado(link.fechado, prova.data) : null,
    cadastros,
    tecnicos,
    admin: s.role === "admin",
  });
}

// POST /api/staff/cadastros/[id] — só escritório. { acao: "criar" | "trocar" }
//  | { acao: "config", pedir_setor?, pedir_pelotao?, setores?, fechado? } | { acao: "tecnico", tecnico_id, liberado }
export async function POST(req: NextRequest, { params }: Ctx) {
  await initDB();
  const s = await getStaffSession();
  if (!s) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  if (s.role !== "admin") return NextResponse.json({ error: "Apenas o escritório" }, { status: 403 });
  const id = Number((await params).id);
  const prova = await lerProva(id);
  if (!prova) return NextResponse.json({ error: "Prova não encontrada" }, { status: 404 });
  const ref = `#${prova.numero} ${prova.nome}`;
  const b = (await req.json().catch(() => null)) || {};

  if (b.acao === "criar") {
    await criarLink(id, s.usuario);
    await registrarAuditoria(req, s.usuario, "Criou link de cadastro do staff", ref);
  } else if (b.acao === "trocar") {
    await trocarLink(id);
    await registrarAuditoria(req, s.usuario, "Trocou link de cadastro do staff", ref);
  } else if (b.acao === "config") {
    const sets: string[] = [];
    const args: unknown[] = [];
    for (const campo of ["pedir_setor", "pedir_pelotao", "fechado"] as const) {
      if (typeof b[campo] === "boolean") {
        sets.push(`${campo} = ?`);
        args.push(b[campo] ? 1 : 0);
      }
    }
    if (b.setores !== undefined) {
      sets.push("setores = ?");
      args.push(normalizarSetores(b.setores).join("\n"));
    }
    if (sets.length === 0) return NextResponse.json({ error: "Nada para salvar" }, { status: 400 });
    await dbRun(`UPDATE staff_cadastro_link SET ${sets.join(", ")} WHERE evento_id = ?`, ...args, id);
  } else if (b.acao === "tecnico") {
    const tecnicoId = Number(b.tecnico_id);
    const t = await dbGet<{ nome: string }>(
      "SELECT t.nome FROM evento_tecnicos et JOIN tecnicos t ON t.id = et.tecnico_id WHERE et.evento_id = ? AND et.tecnico_id = ?",
      id,
      tecnicoId
    );
    if (!t) return NextResponse.json({ error: "Este técnico não está escalado na prova" }, { status: 400 });
    await dbRun(
      b.liberado === true
        ? "INSERT OR IGNORE INTO staff_cadastro_tecnico (evento_id, tecnico_id) VALUES (?, ?)"
        : "DELETE FROM staff_cadastro_tecnico WHERE evento_id = ? AND tecnico_id = ?",
      id,
      tecnicoId
    );
    await registrarAuditoria(
      req,
      s.usuario,
      b.liberado === true ? "Liberou cadastros do staff para técnico" : "Tirou acesso do técnico aos cadastros do staff",
      `${t.nome} — ${ref}`
    );
  } else {
    return NextResponse.json({ error: "Ação inválida" }, { status: 400 });
  }
  return NextResponse.json({ ok: true });
}
