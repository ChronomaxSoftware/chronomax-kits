import { NextRequest, NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { ErroRastreio, ativarAparelho } from "@/lib/rastreio-db";

// POST /api/rastreio/ativar — PÚBLICO (app Android): { patrimonio, codigo, modelo, versao } → { token }
export async function POST(req: NextRequest) {
  await initDB();
  const b = await req.json().catch(() => ({}));
  try {
    return NextResponse.json(await ativarAparelho(b.patrimonio, b.codigo, b.modelo, b.versao));
  } catch (e) {
    if (e instanceof ErroRastreio) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
