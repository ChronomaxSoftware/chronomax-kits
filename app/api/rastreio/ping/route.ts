import { NextRequest, NextResponse } from "next/server";
import { initDB } from "@/lib/db";
import { validarDiag, validarPontos } from "@/lib/rastreio";
import { aparelhoDoToken, registrarPontos, senhaParaApp } from "@/lib/rastreio-db";

// POST /api/rastreio/ping — PÚBLICO (app Android), Authorization: Bearer <token>
// { versao, diag, pontos: [{ tipo: ligou|periodico|desligou|manual, em, lat, lng, precisao, bateria, carregando }] }
export async function POST(req: NextRequest) {
  await initDB();
  const auth = req.headers.get("authorization") || "";
  const equipamentoId = await aparelhoDoToken(auth.replace(/^Bearer\s+/i, ""));
  // 401 faz o app voltar para a tela de pareamento (rastreio removido ou código trocado)
  if (!equipamentoId) return NextResponse.json({ error: "Aparelho não pareado" }, { status: 401 });
  const b = await req.json().catch(() => ({}));
  const pontos = validarPontos(b.pontos);
  const diag = validarDiag(b.diag);
  // Sem pontos mas com diagnóstico: o app só está avisando que travou/liberou
  const gravados = pontos.length || diag ? await registrarPontos(equipamentoId, pontos, b.versao, diag) : 0;
  return NextResponse.json({ ok: true, gravados, admin: await senhaParaApp() });
}
