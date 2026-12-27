/** Travas do app de rastreio: regras + senha em banco REAL temporário (nunca toca no Turso). */
import { beforeAll, describe, expect, it } from "vitest";
import { pbkdf2Sync } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { situacaoTrava, validarDiag, validarSenhaAparelho } from "./rastreio";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kits-trava-"));
process.env.TURSO_DATABASE_URL = "file:" + path.join(dir, "teste.db").replace(/\\/g, "/");
delete process.env.TURSO_AUTH_TOKEN;
const { initDB, dbGet } = await import("./db");
const { definirSenhaAparelho, lerSenhaAparelho, senhaParaApp } = await import("./rastreio-db");

describe("regras", () => {
  it("senha fraca ou com acento é recusada", () => {
    for (const s of ["", undefined, "curta1", "11111111", "12345678", "87654321", "senha com espaço", "açãoação1"]) {
      expect(validarSenhaAparelho(s)).toBeTruthy();
    }
    expect(validarSenhaAparelho("Teste#2027")).toBeNull();
  });
  it("situação da trava", () => {
    expect(situacaoTrava(null)).toBe("sem_trava");
    expect(situacaoTrava({ dono: false, senha: "aabbccdd" })).toBe("sem_trava");
    expect(situacaoTrava({ dono: true, travado: false })).toBe("falta_senha");
    expect(situacaoTrava({ dono: true, travado: false, senha: "aabbccdd" })).toBe("liberado");
    expect(situacaoTrava({ dono: true, travado: true, senha: "aabbccdd" })).toBe("travado");
  });
  it("diagnóstico aceita só o formato certo", () => {
    expect(validarDiag({ dono: true, travado: "sim", senha: "<script>" })).toEqual({ dono: true });
    expect(validarDiag({ senha: "0123abcd" })).toEqual({ senha: "0123abcd" });
  });
});

describe("senha", () => {
  beforeAll(() => initDB());
  it("guarda só o hash e o app consegue conferir", async () => {
    expect(await senhaParaApp()).toBeNull();
    await expect(definirSenhaAparelho("curta", "x")).rejects.toThrow(/pelo menos/);
    await definirSenhaAparelho("Teste#2027", "Daniel");
    const s = (await senhaParaApp())!;
    expect(Object.keys(s).sort()).toEqual(["hash", "iter", "sal"]);
    expect(pbkdf2Sync("Teste#2027", Buffer.from(s.sal, "hex"), s.iter, 32, "sha256").toString("hex")).toBe(s.hash);
    const cru = await dbGet<{ valor: string }>("SELECT valor FROM settings WHERE chave = 'rastreio_senha_admin'");
    expect(cru!.valor).not.toContain("Teste#2027");
    await definirSenhaAparelho("Outra#2027", "Daniel");
    expect((await lerSenhaAparelho())!.sal).not.toBe(s.sal);
  });
});
