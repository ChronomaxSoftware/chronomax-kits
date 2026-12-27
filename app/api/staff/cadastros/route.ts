import { NextResponse } from "next/server";
import { dbAll, initDB } from "@/lib/db";
import { getStaffSession } from "@/lib/staff-auth";
import { provaNaJanelaStaff } from "@/lib/staff-prova";

// GET /api/staff/cadastros — provas para a aba Cadastros.
// Escritório: a janela do Staff + qualquer prova que já tenha cadastro. Técnico: só as liberadas, na janela.
export async function GET() {
  await initDB();
  const s = await getStaffSession();
  if (!s) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const tecnico = s.role === "tecnico";

  const provas = await dbAll<{ id: number; numero: string; nome: string; data: string; cadastros: number }>(
    `SELECT v.id, v.numero, v.nome, v.data,
            (SELECT COUNT(*) FROM staff_cadastro_pessoas c WHERE c.evento_id = v.id) AS cadastros
       FROM eventos v
      ${
        tecnico
          ? `WHERE v.id IN (SELECT c.evento_id FROM staff_cadastro_tecnico c
               JOIN evento_tecnicos et ON et.evento_id = c.evento_id AND et.tecnico_id = c.tecnico_id
              WHERE c.tecnico_id = ?)`
          : ""
      }`,
    ...(tecnico ? [s.tecnicoId ?? 0] : [])
  );
  return NextResponse.json(provas.filter((p) => provaNaJanelaStaff(p.data) || (!tecnico && p.cadastros > 0)));
}
