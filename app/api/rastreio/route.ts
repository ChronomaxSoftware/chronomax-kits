import { NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { getSession } from "@/lib/session";
import { listarRastreio } from "@/lib/rastreio-db";

// GET /api/rastreio — celulares do Inventário com a última posição (só escritório)
export async function GET() {
  await initDB();
  const s = await getSession();
  if (!s.isLoggedIn || s.role === "tecnico") return NextResponse.json({ error: "Não autorizado" }, { status: 401 });
  return NextResponse.json({ agora: new Date().toISOString(), celulares: await listarRastreio() });
}
