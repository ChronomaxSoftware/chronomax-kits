import { NextRequest, NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { getSession } from "@/lib/session";
import { ErroRastreio, gerarCodigoPareamento, historicoAparelho, removerRastreio } from "@/lib/rastreio-db";

type Ctx = { params: Promise<{ id: string }> };

async function escritorio() {
  const s = await getSession();
  return s.isLoggedIn && s.role !== "tecnico";
}

// GET /api/rastreio/[id] — histórico (últimos 200 pontos) do celular
export async function GET(_req: NextRequest, { params }: Ctx) {
  await initDB();
  if (!(await escritorio())) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  return NextResponse.json(await historicoAparelho(Number((await params).id)));
}

// POST /api/rastreio/[id] — gera (ou troca) o código de pareamento; o código só aparece aqui
export async function POST(_req: NextRequest, { params }: Ctx) {
  await initDB();
  if (!(await escritorio())) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  try {
    return NextResponse.json(await gerarCodigoPareamento(Number((await params).id)));
  } catch (e) {
    if (e instanceof ErroRastreio) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}

// DELETE /api/rastreio/[id] — para de rastrear (apaga pareamento e histórico)
export async function DELETE(_req: NextRequest, { params }: Ctx) {
  await initDB();
  if (!(await escritorio())) return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  await removerRastreio(Number((await params).id));
  return NextResponse.json({ ok: true });
}
