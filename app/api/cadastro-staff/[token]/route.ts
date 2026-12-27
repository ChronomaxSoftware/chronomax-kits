import { NextRequest, NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { cadastrarPeloLink, formularioDoToken } from "@/lib/cadastro-staff-db";

type Ctx = { params: Promise<{ token: string }> };

// GET /api/cadastro-staff/[token] — PÚBLICO: o que o formulário precisa mostrar (nunca a lista)
export async function GET(_req: NextRequest, { params }: Ctx) {
  await initDB();
  const f = await formularioDoToken((await params).token);
  if (!f) return NextResponse.json({ error: "Link inválido. Peça um novo link para o responsável." }, { status: 404 });
  if (f.encerrado) return NextResponse.json({ error: f.encerrado }, { status: 410 });
  const { pedir_setor, pedir_pelotao, setores } = f.link;
  return NextResponse.json({ prova: f.prova, pedir_setor, pedir_pelotao, setores: pedir_setor ? setores : [] });
}

// POST /api/cadastro-staff/[token] { nome, cpf, celular, setor?, pelotao? } — PÚBLICO: envia o cadastro
export async function POST(req: NextRequest, { params }: Ctx) {
  await initDB();
  const b = await req.json().catch(() => null);
  const falha = await cadastrarPeloLink((await params).token, b && typeof b === "object" ? b : {});
  if (falha) return NextResponse.json({ error: falha.erro }, { status: falha.status });
  return NextResponse.json({ ok: true });
}
