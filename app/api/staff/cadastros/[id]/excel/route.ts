import { NextRequest, NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { dbGet, initDB } from "@/lib/db";
import { getStaffSession } from "@/lib/staff-auth";
import { registrarAuditoria } from "@/lib/staff-audit";
import { formatarCpf } from "@/lib/cadastro-staff";
import { listarPessoas } from "@/lib/cadastro-staff-db";

export const runtime = "nodejs";

const quando = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", dateStyle: "short", timeStyle: "short" }) : "";

// GET /api/staff/cadastros/[id]/excel — planilha dos cadastros da prova (só escritório)
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  await initDB();
  const s = await getStaffSession();
  if (!s) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  if (s.role !== "admin") return NextResponse.json({ error: "Apenas o escritório" }, { status: 403 });
  const id = Number((await params).id);
  const prova = await dbGet<{ numero: string; nome: string }>("SELECT numero, nome FROM eventos WHERE id = ?", id);
  if (!prova) return NextResponse.json({ error: "Prova não encontrada" }, { status: 404 });
  const linhas = await listarPessoas(id);

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Staff");
  ws.columns = [
    { header: "Nome", key: "nome", width: 40 },
    { header: "CPF", key: "cpf", width: 16 },
    { header: "Celular atual", key: "celular", width: 18 },
    { header: "Setor", key: "setor", width: 18 },
    { header: "Pelotão", key: "pelotao", width: 18 },
    { header: "Cadastrado em", key: "em", width: 20 },
  ];
  for (const l of linhas) {
    ws.addRow({
      nome: l.nome,
      cpf: formatarCpf(l.cpf),
      celular: l.usos.find((u) => !u.devolvido_em)?.celular || "",
      setor: l.setor || "",
      pelotao: l.pelotao || "",
      em: quando(l.criado_em),
    });
  }
  ws.getRow(1).font = { bold: true };
  ws.views = [{ state: "frozen", ySplit: 1 }];
  ws.autoFilter = { from: "A1", to: "F1" };

  const hist = wb.addWorksheet("Histórico de celulares");
  hist.columns = [
    { header: "Celular", key: "celular", width: 16 },
    { header: "Nome", key: "nome", width: 40 },
    { header: "CPF", key: "cpf", width: 16 },
    { header: "Pegou em", key: "pego", width: 20 },
    { header: "Devolveu em", key: "devolvido", width: 20 },
  ];
  const usos = linhas.flatMap((l) => l.usos.map((u) => ({ ...u, nome: l.nome, cpf: l.cpf }))).sort((a, b) => a.id - b.id);
  for (const u of usos) {
    hist.addRow({
      celular: u.celular,
      nome: u.nome,
      cpf: formatarCpf(u.cpf),
      pego: quando(u.pego_em),
      devolvido: quando(u.devolvido_em) || "Está com a pessoa",
    });
  }
  hist.getRow(1).font = { bold: true };
  hist.views = [{ state: "frozen", ySplit: 1 }];
  hist.autoFilter = { from: "A1", to: "E1" };

  const buf = await wb.xlsx.writeBuffer();
  await registrarAuditoria(req, s.usuario, "Exportou cadastros do staff", `#${prova.numero} ${prova.nome} — ${linhas.length} pessoa(s)`);
  const arquivo = `staff_${prova.numero}`.replace(/[^\w\-]/g, "_");
  return new NextResponse(Buffer.from(buf), {
    headers: {
      "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "Content-Disposition": `attachment; filename="${arquivo}.xlsx"`,
      "Cache-Control": "no-store",
    },
  });
}
