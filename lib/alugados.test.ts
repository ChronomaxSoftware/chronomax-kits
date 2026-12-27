/** Celulares alugados: regras + banco REAL temporário (nunca toca no Turso). */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { dataIso, lerIds, ordemPatrimonio, validarLoteAlugados } from "./alugados";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kits-alugados-"));
process.env.TURSO_DATABASE_URL = "file:" + path.join(dir, "teste.db").replace(/\\/g, "/");
delete process.env.TURSO_AUTH_TOKEN;
const { initDB, dbAll, dbGet, dbRun } = await import("./db");
const { cadastrarAlugados, codigosAlugados, devolverAlugados, listarDevolvidos } = await import("./alugados-db");
const { ativarAparelho, aparelhoDoToken, registrarPontos } = await import("./rastreio-db");

const lote = (de: number, ate: number) => {
  const v = validarLoteAlugados({ de, ate, locadora: " Loca X ", devolver_ate: "2027-01-15" });
  if ("erro" in v) throw new Error(v.erro);
  return v.dados;
};

describe("regras", () => {
  it("valida o intervalo e a data", () => {
    expect(lote(1, 20).numeros).toHaveLength(20);
    expect(lote(1, 20)).toMatchObject({ locadora: "Loca X", devolver_ate: "2027-01-15" });
    for (const b of [{ de: 5, ate: 1 }, { de: 0, ate: 3 }, { de: 1, ate: 500 }, { de: "x", ate: 2 }, { de: 1, ate: 2, devolver_ate: "2027-02-31" }]) {
      expect(validarLoteAlugados(b)).toHaveProperty("erro");
    }
    expect(dataIso("2027-13-01")).toBeNull();
    expect(lerIds([1, 1, 2])).toEqual([1, 2]);
    expect(lerIds([])).toBeNull();
    expect(lerIds(["1"])).toBeNull();
    expect(["10", "2", "1"].sort(ordemPatrimonio)).toEqual(["1", "2", "10"]);
  });
});

describe("banco", () => {
  let ids: number[] = [];
  let token = "";
  beforeAll(async () => {
    await initDB();
    await dbRun("INSERT INTO equipamentos (tipo, patrimonio) VALUES ('Celular', '25')");
  });

  it("cadastra 1 a 20; número repetido não cadastra nenhum", async () => {
    ids = await cadastrarAlugados(lote(1, 20), null, "Daniel");
    expect(ids).toHaveLength(20);
    await expect(cadastrarAlugados(lote(18, 26), null, "x")).rejects.toThrow(/18, 19, 20, 25/);
    expect((await dbGet<{ n: number }>("SELECT COUNT(*) AS n FROM equipamentos"))!.n).toBe(21);
  });

  it("gera os códigos só dos alugados sem app; o ativo não perde o pareamento", async () => {
    const c = await codigosAlugados();
    expect(c.map((x) => x.patrimonio)).toEqual(lote(1, 20).numeros);
    token = (await ativarAparelho("1", c[0].codigo, "Samsung A05", "1.2")).token;
    const c2 = await codigosAlugados();
    expect(c2).toHaveLength(19);
    expect(await aparelhoDoToken(token)).toBe(ids[0]);
    await expect(ativarAparelho("2", c[1].codigo, "", "")).rejects.toThrow(/não confere/);
    await ativarAparelho("2", c2[0].codigo, "", "");
  });

  it("não devolve com prova, em campo, travado ou que não é alugado (tudo ou nada)", async () => {
    const proprio = (await dbGet<{ id: number }>("SELECT id FROM equipamentos WHERE patrimonio = '25'"))!.id;
    await expect(devolverAlugados([ids[0], proprio], "x")).rejects.toThrow(/25: não é alugado/);
    await dbRun("INSERT INTO eventos (id, numero, nome, data) VALUES (9, '9', 'Prova', '15/01/2027')");
    await dbRun("UPDATE equipamentos SET evento_id = 9, status = 'alocado' WHERE id = ?", ids[2]);
    await dbRun("UPDATE equipamentos SET status = 'em_campo' WHERE id = ?", ids[3]);
    await registrarPontos(ids[1], [], "1.2", { dono: true, travado: true });
    await expect(devolverAlugados(ids, "x")).rejects.toThrow(/2: ainda está com a trava.*3: está separado.*4: está em campo/);
    expect(await dbAll("SELECT id FROM equipamentos WHERE alugado = 1")).toHaveLength(20);
    await registrarPontos(ids[1], [], "1.2", { dono: false });
    await dbRun("UPDATE equipamentos SET evento_id = NULL, status = 'disponivel' WHERE alugado = 1");
  });

  it("devolve: sai de tudo, o app para e fica o registro; os números podem ser usados de novo", async () => {
    expect(await devolverAlugados(ids, "Daniel")).toBe(20);
    expect(await dbAll("SELECT patrimonio FROM equipamentos")).toEqual([{ patrimonio: "25" }]);
    expect(await dbAll("SELECT * FROM rastreio_aparelhos")).toEqual([]);
    expect(await aparelhoDoToken(token)).toBeNull();
    const d = await listarDevolvidos();
    expect(d).toHaveLength(20);
    expect(d[0]).toMatchObject({ patrimonio: "1", modelo: "Samsung A05", locadora: "Loca X", devolvido_por: "Daniel" });
    await expect(devolverAlugados(ids, "x")).rejects.toThrow(/não existe mais/);
    expect(await cadastrarAlugados(lote(1, 20), null, "Daniel")).toHaveLength(20);
  });
});
