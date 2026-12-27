import { NextRequest, NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { getSession } from "@/lib/session";
import { ErroRastreio, definirSenhaAparelho } from "@/lib/rastreio-db";
import { registrarAuditoria } from "@/lib/staff-audit";

// POST /api/rastreio/senha { senha } — cria/troca a senha de administrador dos celulares (só escritório)
export async function POST(req: NextRequest) {
  await initDB();
  const s = await getSession();
  if (!s.isLoggedIn || s.role !== "admin") return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  const b = (await req.json().catch(() => null)) || {};
  const usuario = s.name || s.username || "?";
  try {
    await definirSenhaAparelho(b.senha, usuario);
  } catch (e) {
    if (e instanceof ErroRastreio) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
  await registrarAuditoria(req, usuario, "Definiu a senha de administrador dos celulares");
  return NextResponse.json({ ok: true });
}
