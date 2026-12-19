import { describe, expect, it } from "vitest";
import {
  codigoValido,
  gerarCodigo,
  haQuanto,
  normalizarCodigo,
  situacaoAparelho,
  textoAlertaSumido,
  validarPontos,
} from "./rastreio";

const AGORA = new Date("2026-12-19T15:00:00Z");

describe("código de pareamento", () => {
  it("8 caracteres sem ambíguos", () => {
    const c = gerarCodigo((n) => Uint8Array.from({ length: n }, (_, i) => i * 37));
    expect(c).toHaveLength(8);
    expect(c).not.toMatch(/[01OIL]/);
  });
  it("normaliza o que foi digitado", () => {
    expect(normalizarCodigo(" abcd-ef 23 ")).toBe("ABCDEF23");
  });
  it("vale 48 h", () => {
    expect(codigoValido("2026-12-18T15:00:00Z", AGORA)).toBe(true);
    expect(codigoValido("2026-12-17T14:00:00Z", AGORA)).toBe(false);
    expect(codigoValido(null, AGORA)).toBe(false);
  });
});

describe("situacaoAparelho", () => {
  it("cada faixa", () => {
    expect(situacaoAparelho(null, AGORA)).toBe("nao_instalado");
    expect(situacaoAparelho({ codigo_hash: "x" }, AGORA)).toBe("aguardando");
    const a = (min: number) => ({
      ativado_em: "2026-12-01T00:00:00Z",
      ultimo_sinal_em: new Date(AGORA.getTime() - min * 60_000).toISOString(),
    });
    expect(situacaoAparelho(a(10), AGORA)).toBe("com_sinal");
    expect(situacaoAparelho(a(120), AGORA)).toBe("sem_sinal");
    expect(situacaoAparelho(a(25 * 60), AGORA)).toBe("sumido");
  });
});

describe("haQuanto", () => {
  it("formata", () => {
    expect(haQuanto("2026-12-19T14:59:30Z", AGORA)).toBe("agora");
    expect(haQuanto("2026-12-19T14:48:00Z", AGORA)).toBe("há 12 min");
    expect(haQuanto("2026-12-19T12:00:00Z", AGORA)).toBe("há 3 h");
    expect(haQuanto("2026-12-16T15:00:00Z", AGORA)).toBe("há 3 dias");
  });
});

describe("validarPontos", () => {
  it("limpa, corrige relógio e ordena", () => {
    const r = validarPontos(
      [
        { tipo: "periodico", em: "2026-12-19T14:30:00Z", lat: -23.5, lng: -46.6, precisao: 12, bateria: 80.4, carregando: true },
        { tipo: "ligou", em: "2026-12-19T14:00:00Z", lat: 0, lng: 0, bateria: 150 },
        { tipo: "xpto", em: "2030-01-01T00:00:00Z" },
        { tipo: "ligou", em: "2026-01-01T00:00:00Z" },
        "lixo",
      ],
      AGORA
    );
    expect(r).toHaveLength(3);
    expect(r[0]).toMatchObject({ tipo: "ligou", lat: null, lng: null, bateria: null });
    expect(r[1]).toMatchObject({ tipo: "periodico", lat: -23.5, bateria: 80, carregando: 1, precisao: 12 });
    expect(r[2]).toMatchObject({ tipo: "periodico", em: AGORA.toISOString() });
  });
  it("não é lista → vazio", () => {
    expect(validarPontos({}, AGORA)).toEqual([]);
  });
});

describe("textoAlertaSumido", () => {
  it("com prova e posição", () => {
    expect(
      textoAlertaSumido(
        { patrimonio: "CEL-12", ultimo_sinal_em: "2026-12-17T15:00:00Z", evento_nome: "Corrida", evento_numero: "5000", lat: 1, lng: 2 },
        AGORA
      )
    ).toBe("📍 Celular CEL-12 sem sinal há 2 dias — Corrida (#5000) · última posição no 📍 Rastreio");
  });
});

import { avisosDiag, validarDiag } from "./rastreio";

describe("diagnóstico do celular", () => {
  it("valida só os campos conhecidos", () => {
    expect(validarDiag({ tempo_todo: false, bateria_livre: "sim", android: 34, x: 1 })).toEqual({ tempo_todo: false, android: 34 });
    expect(validarDiag("lixo")).toBeNull();
    expect(validarDiag({})).toBeNull();
  });
  it("avisa o que falta", () => {
    expect(avisosDiag({ localizacao: true, tempo_todo: false, bateria_livre: false, gps_ligado: true })).toEqual([
      'localização só com o app aberto (falta "Permitir o tempo todo")',
      "bateria com restrição (o Android pausa o app)",
    ]);
    expect(avisosDiag({ localizacao: true, tempo_todo: true, bateria_livre: true, alarme_exato: true, gps_ligado: true, notificacao: true })).toEqual([]);
    expect(avisosDiag(null)).toEqual([]);
  });
});
