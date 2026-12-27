import { NextRequest, NextResponse } from "next/server";
import { dbBatch, dbGet, dbRun, initDB } from "@/lib/db";
import { getStaffSession } from "@/lib/staff-auth";
import { registrarAuditoria } from "@/lib/staff-audit";
import { textoCurto } from "@/lib/cadastro-staff";
import { podeVerCadastros } from "@/lib/cadastro-staff-db";

type Ctx = { params: Promise<{ id: string; cadastroId: string }> };

// PATCH /api/staff/cadastros/[id]/[cadastroId] { setor?, pelotao? } | { devolveu: true } — escritório ou técnico liberado
export async function PATCH(req: NextRequest, { params }: Ctx) {
  await initDB();
  const s = await getStaffSession();
  if (!s) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const p = await params;
  const id = Number(p.id);
  if (!(await podeVerCadastros(s, id))) return NextResponse.json({ error: "Sem acesso" }, { status: 403 });

  const b = (await req.json().catch(() => null)) || {};
  if (b.devolveu === true) {
    await dbRun(
      "UPDATE staff_cadastro_celulares SET devolvido_em = ? WHERE pessoa_id = ? AND evento_id = ? AND devolvido_em IS NULL",
      new Date().toISOString(),
      Number(p.cadastroId),
      id
    );
    return NextResponse.json({ ok: true });
  }
  const campos = (["setor", "pelotao"] as const).filter((c) => b[c] !== undefined);
  if (campos.length === 0) return NextResponse.json({ error: "Nada para salvar" }, { status: 400 });
  const r = await dbRun(
    `UPDATE staff_cadastro_pessoas SET ${campos.map((c) => `${c} = ?`).join(", ")} WHERE id = ? AND evento_id = ?`,
    ...campos.map((c) => textoCurto(b[c])),
    Number(p.cadastroId),
    id
  );
  if (r.changes === 0) return NextResponse.json({ error: "Cadastro não encontrado" }, { status: 404 });
  return NextResponse.json({ ok: true });
}

// DELETE /api/staff/cadastros/[id]/[cadastroId] — só escritório
export async function DELETE(req: NextRequest, { params }: Ctx) {
  await initDB();
  const s = await getStaffSession();
  if (!s) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  if (s.role !== "admin") return NextResponse.json({ error: "Apenas o escritório" }, { status: 403 });
  const p = await params;
  const args = [Number(p.cadastroId), Number(p.id)];
  const c = await dbGet<{ nome: string }>("SELECT nome FROM staff_cadastro_pessoas WHERE id = ? AND evento_id = ?", ...args);
  if (!c) return NextResponse.json({ error: "Cadastro não encontrado" }, { status: 404 });
  await dbBatch([
    { sql: "DELETE FROM staff_cadastro_celulares WHERE pessoa_id = ? AND evento_id = ?", args },
    { sql: "DELETE FROM staff_cadastro_pessoas WHERE id = ? AND evento_id = ?", args },
  ]);
  await registrarAuditoria(req, s.usuario, "Excluiu cadastro do staff", `${c.nome} — prova id ${p.id}`);
  return NextResponse.json({ ok: true });
}
