/**
 * Rastreio dos celulares da entrega de kit (app Android "Rastreio Chronomax").
 * Funções puras: código de pareamento, situação do aparelho, validação dos pontos e texto do alerta.
 */

/** Letras/números sem os ambíguos (0/O, 1/I/L) — o código é digitado no celular. */
const ALFABETO_CODIGO = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export const CODIGO_VALIDADE_HORAS = 48;
/** Acima disso sem sinal o aparelho fica amarelo ("sem sinal"). O app manda a cada 15 min. */
export const MIN_SEM_SINAL = 40;
/** Acima disso vira vermelho ("sumido") e, se estiver numa prova, gera alerta no sino. */
export const HORAS_SUMIDO = 24;
export const DIAS_GUARDAR_HISTORICO = 90;
export const MAX_PONTOS_POR_ENVIO = 500;

export function gerarCodigo(aleatorio: (n: number) => Uint8Array): string {
  const bytes = aleatorio(8);
  let s = "";
  for (const b of bytes) s += ALFABETO_CODIGO[b % ALFABETO_CODIGO.length];
  return s;
}

/** O que a pessoa digitou → formato do código (maiúsculas, sem espaço/traço). */
export function normalizarCodigo(c: unknown): string {
  return String(c ?? "")
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "");
}

export function codigoValido(criadoEm: string | null | undefined, agora: Date = new Date()): boolean {
  if (!criadoEm) return false;
  const t = Date.parse(criadoEm);
  return Number.isFinite(t) && agora.getTime() - t <= CODIGO_VALIDADE_HORAS * 3600_000;
}

export type Situacao = "nao_instalado" | "aguardando" | "com_sinal" | "sem_sinal" | "sumido";

export function situacaoAparelho(
  a: { ativado_em?: string | null; ultimo_sinal_em?: string | null; codigo_hash?: string | null } | null | undefined,
  agora: Date = new Date()
): Situacao {
  if (!a || (!a.ativado_em && !a.codigo_hash)) return "nao_instalado";
  if (!a.ativado_em) return "aguardando";
  const t = Date.parse(a.ultimo_sinal_em || a.ativado_em);
  if (!Number.isFinite(t)) return "sem_sinal";
  const min = (agora.getTime() - t) / 60_000;
  if (min <= MIN_SEM_SINAL) return "com_sinal";
  if (min < HORAS_SUMIDO * 60) return "sem_sinal";
  return "sumido";
}

/** "agora", "há 12 min", "há 3 h", "há 2 dias" */
export function haQuanto(iso: string | null | undefined, agora: Date = new Date()): string {
  if (!iso) return "—";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "—";
  const min = Math.max(0, Math.round((agora.getTime() - t) / 60_000));
  if (min < 2) return "agora";
  if (min < 60) return `há ${min} min`;
  const h = Math.floor(min / 60);
  if (h < 48) return `há ${h} h`;
  return `há ${Math.floor(h / 24)} dias`;
}

export type TipoPonto = "ligou" | "periodico" | "desligou" | "manual";
const TIPOS: TipoPonto[] = ["ligou", "periodico", "desligou", "manual"];

export type Ponto = {
  tipo: TipoPonto;
  em: string;
  lat: number | null;
  lng: number | null;
  precisao: number | null;
  bateria: number | null;
  carregando: number | null;
};

function num(v: unknown, min: number, max: number): number | null {
  const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN;
  return Number.isFinite(n) && n >= min && n <= max ? n : null;
}

/**
 * Pontos enviados pelo app → só os válidos, em ordem de hora. Hora do celular no futuro
 * (relógio errado) vira a hora do recebimento; muito antiga (> 90 dias) é descartada.
 */
export function validarPontos(lista: unknown, agora: Date = new Date()): Ponto[] {
  if (!Array.isArray(lista)) return [];
  const limiteAntigo = agora.getTime() - DIAS_GUARDAR_HISTORICO * 86400_000;
  const out: Ponto[] = [];
  for (const p of lista.slice(0, MAX_PONTOS_POR_ENVIO)) {
    if (!p || typeof p !== "object") continue;
    const o = p as Record<string, unknown>;
    const tipo = TIPOS.includes(o.tipo as TipoPonto) ? (o.tipo as TipoPonto) : "periodico";
    let t = typeof o.em === "number" ? o.em : Date.parse(String(o.em ?? ""));
    if (!Number.isFinite(t)) t = agora.getTime();
    if (t < limiteAntigo) continue;
    if (t > agora.getTime() + 5 * 60_000) t = agora.getTime();
    let lat = num(o.lat, -90, 90);
    let lng = num(o.lng, -180, 180);
    if (lat === null || lng === null || (lat === 0 && lng === 0)) lat = lng = null;
    const bat = num(o.bateria, 0, 100);
    out.push({
      tipo,
      em: new Date(t).toISOString(),
      lat,
      lng,
      precisao: lat === null ? null : num(o.precisao, 0, 1_000_000),
      bateria: bat === null ? null : Math.round(bat),
      carregando: o.carregando === true ? 1 : o.carregando === false ? 0 : null,
    });
  }
  return out.sort((a, b) => a.em.localeCompare(b.em));
}

/** Link do Google Maps para a posição. */
export function linkMapa(lat: number, lng: number): string {
  return `https://www.google.com/maps?q=${lat},${lng}`;
}

/** Mapa embutido (OpenStreetMap) centrado no ponto, com marcador. */
export function linkMapaEmbutido(lat: number, lng: number, raio = 0.01): string {
  const bbox = [lng - raio, lat - raio, lng + raio, lat + raio].map((n) => n.toFixed(5)).join(",");
  return `https://www.openstreetmap.org/export/embed.html?bbox=${bbox}&layer=mapnik&marker=${lat},${lng}`;
}

export function textoAlertaSumido(a: {
  patrimonio: string;
  ultimo_sinal_em: string | null;
  evento_numero?: string | null;
  evento_nome?: string | null;
  lat?: number | null;
  lng?: number | null;
}, agora: Date = new Date()): string {
  const prova = a.evento_nome ? ` — ${a.evento_nome}${a.evento_numero ? ` (#${a.evento_numero})` : ""}` : "";
  const onde = a.lat != null && a.lng != null ? " · última posição no 📍 Rastreio" : " · sem posição registrada";
  return `📍 Celular ${a.patrimonio} sem sinal ${haQuanto(a.ultimo_sinal_em, agora)}${prova}${onde}`;
}

/** O que está liberado no celular (o app 1.1+ manda em cada envio). */
export type Diag = {
  localizacao?: boolean;
  tempo_todo?: boolean;
  gps_ligado?: boolean;
  bateria_livre?: boolean;
  alarme_exato?: boolean;
  notificacao?: boolean;
  android?: number;
  /** App 1.2+: é o "Dono do dispositivo" (ativado por cabo) e está com as travas. */
  dono?: boolean;
  travado?: boolean;
  /** Começo do sal da senha de administrador que está no celular. */
  senha?: string;
};
const CHAVES_DIAG = ["localizacao", "tempo_todo", "gps_ligado", "bateria_livre", "alarme_exato", "notificacao", "dono", "travado"] as const;

/** Só os campos conhecidos, com o tipo certo; nada válido → null. */
export function validarDiag(d: unknown): Diag | null {
  if (!d || typeof d !== "object") return null;
  const o = d as Record<string, unknown>;
  const out: Diag = {};
  for (const k of CHAVES_DIAG) if (typeof o[k] === "boolean") out[k] = o[k] as boolean;
  if (typeof o.android === "number" && Number.isInteger(o.android) && o.android > 0 && o.android < 100) out.android = o.android;
  if (typeof o.senha === "string" && /^[0-9a-f]{8}$/.test(o.senha)) out.senha = o.senha;
  return Object.keys(out).length ? out : null;
}

/** Avisos do que falta liberar no celular (vazio = tudo certo). */
export function avisosDiag(d: Diag | null | undefined): string[] {
  if (!d) return [];
  const a: string[] = [];
  if (d.localizacao === false) a.push("sem permissão de localização");
  else if (d.tempo_todo === false) a.push("localização só com o app aberto (falta \"Permitir o tempo todo\")");
  if (d.gps_ligado === false) a.push("localização (GPS) do celular desligada");
  if (d.bateria_livre === false) a.push("bateria com restrição (o Android pausa o app)");
  if (d.alarme_exato === false) a.push("sem permissão de alarmes (envios podem atrasar)");
  if (d.notificacao === false) a.push("notificações bloqueadas");
  return a;
}

// ── Travas (app 1.2+) ──

export const SENHA_MINIMA_APARELHO = 8;

/** Senha de administrador dos celulares. Sem acento: é digitada em teclados diferentes. */
export function validarSenhaAparelho(s: unknown): string | null {
  const t = typeof s === "string" ? s : "";
  if (t.length < SENHA_MINIMA_APARELHO) return `A senha deve ter pelo menos ${SENHA_MINIMA_APARELHO} caracteres`;
  if (t.length > 64) return "A senha pode ter no máximo 64 caracteres";
  if (!/^[\x21-\x7e]+$/.test(t)) return "Use só letras sem acento, números e símbolos, sem espaço";
  if (/^(.)\1+$/.test(t) || "01234567890123456789".includes(t) || "98765432109876543210".includes(t)) return "Senha muito fácil. Escolha outra";
  return null;
}

export type SituacaoTrava = "travado" | "liberado" | "falta_senha" | "sem_trava";

export function situacaoTrava(d: Diag | null | undefined): SituacaoTrava {
  if (!d?.dono) return "sem_trava";
  if (d.travado) return "travado";
  return d.senha ? "liberado" : "falta_senha";
}
