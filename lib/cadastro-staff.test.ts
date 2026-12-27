/** Regras + banco REAL temporário (nunca toca no Turso). */
import { beforeAll, describe, expect, it } from "vitest";
import fs from "fs";
import os from "os";
import path from "path";
import { celularValido, cpfValido, formatarCelular, formatarCpf, motivoFechado, normalizarSetores, validarCadastro } from "./cadastro-staff";

const dir = fs.mkdtempSync(path.join(os.tmpdir(), "kits-cadastro-"));
process.env.TURSO_DATABASE_URL = "file:" + path.join(dir, "teste.db").replace(/\\/g, "/");
delete process.env.TURSO_AUTH_TOKEN;
const { initDB, dbRun, dbAll, dbBatch } = await import("./db");
const { cadastrarPeloLink, criarLink, lerLink, podeVerCadastros, trocarLink } = await import("./cadastro-staff-db");
const { statementsApagarEventos } = await import("./eventos-remocao");

const pessoa = { nome: "Maria  da Silva", cpf: "529.982.247-25", celular: "+55 (11) 98888-7777" };
const semExtras = { pedir_setor: false, pedir_pelotao: false, setores: [] };

describe("validação", () => {
  it("CPF e celular", () => {
    expect(cpfValido("529.982.247-25")).toBe("52998224725");
    expect(cpfValido("529.982.247-24")).toBeNull();
    expect(cpfValido("111.111.111-11")).toBeNull();
    expect(celularValido("+55 (11) 98888-7777")).toBe("11988887777");
    expect(celularValido("(55) 98888-7777")).toBe("55988887777");
    expect(celularValido("(11) 3888-7777")).toBeNull();
  });
  it("máscaras", () => {
    expect(formatarCpf("52998224725")).toBe("529.982.247-25");
    expect(formatarCpf("5299")).toBe("529.9");
    expect(formatarCelular("+5511988887777")).toBe("(11) 98888-7777");
  });
  it("nome completo; setor e pelotão só quando ligados", () => {
    expect(validarCadastro({ ...pessoa, nome: "Maria" }, semExtras)).toHaveProperty("erro");
    expect(validarCadastro({ ...pessoa, setor: "X" }, semExtras)).toEqual({
      dados: { nome: "Maria da Silva", cpf: "52998224725", celular: "11988887777", setor: null, pelotao: null },
    });
    const regras = { pedir_setor: true, pedir_pelotao: true, setores: ["PCD"] };
    expect(validarCadastro({ ...pessoa, setor: "Outro", pelotao: "A" }, regras)).toHaveProperty("erro");
    expect(validarCadastro({ ...pessoa, setor: "PCD" }, regras)).toHaveProperty("erro");
    expect(validarCadastro({ ...pessoa, setor: "PCD", pelotao: "A" }, regras)).toHaveProperty("dados");
  });
  it("setores sem repetir", () => expect(normalizarSetores("PCD, pcd,\nCaixa ,")).toEqual(["PCD", "Caixa"]));
  it("fecha só depois do dia da prova, no horário de Brasília", () => {
    expect(motivoFechado(false, "10/01/2027", new Date("2027-01-11T02:30:00Z"))).toBeNull(); // 23h30 do dia 10
    expect(motivoFechado(false, "10/01/2027", new Date("2027-01-11T03:30:00Z"))).toBeTruthy();
    expect(motivoFechado(true, "10/01/2027", new Date("2027-01-01T12:00:00Z"))).toBeTruthy();
  });
});

describe("banco", () => {
  let ev = 0;
  let passada = 0;
  let tec = 0;
  beforeAll(async () => {
    await initDB();
    ev = Number((await dbRun("INSERT INTO eventos (numero, nome, data) VALUES ('1', 'Prova', '01/12/2099')")).lastInsertRowid);
    passada = Number((await dbRun("INSERT INTO eventos (numero, nome, data) VALUES ('2', 'Velha', '01/12/2020')")).lastInsertRowid);
    tec = Number((await dbRun("INSERT INTO tecnicos (nome) VALUES ('Tec')")).lastInsertRowid);
    await criarLink(ev, "teste");
    await criarLink(passada, "teste");
  });

  it("grava, recusa CPF repetido, link errado e prova passada", async () => {
    const { token } = (await lerLink(ev))!;
    await criarLink(ev, "teste"); // clicar de novo não troca o link
    expect((await lerLink(ev))!.token).toBe(token);
    expect(await cadastrarPeloLink(token, pessoa)).toBeNull();
    expect((await cadastrarPeloLink(token, pessoa))?.status).toBe(409);
    expect((await cadastrarPeloLink("nada", pessoa))?.status).toBe(404);
    expect((await cadastrarPeloLink((await lerLink(passada))!.token, pessoa))?.status).toBe(410);
    await trocarLink(ev);
    expect((await cadastrarPeloLink(token, pessoa))?.status).toBe(404);
  });

  it("técnico só vê se escalado E liberado", async () => {
    const s = { role: "tecnico" as const, usuario: "Tec", tecnicoId: tec };
    expect(await podeVerCadastros({ role: "admin", usuario: "x" }, ev)).toBe(true);
    await dbRun("INSERT INTO evento_tecnicos (evento_id, tecnico_id) VALUES (?, ?)", ev, tec);
    expect(await podeVerCadastros(s, ev)).toBe(false);
    await dbRun("INSERT INTO staff_cadastro_tecnico (evento_id, tecnico_id) VALUES (?, ?)", ev, tec);
    expect(await podeVerCadastros(s, ev)).toBe(true);
    await dbRun("DELETE FROM evento_tecnicos WHERE evento_id = ?", ev);
    expect(await podeVerCadastros(s, ev)).toBe(false);
  });

  it("apagar a prova apaga os dados pessoais", async () => {
    await dbBatch(statementsApagarEventos([ev], "teste"));
    expect(await dbAll("SELECT id FROM staff_cadastros WHERE evento_id = ?", ev)).toEqual([]);
    expect(await lerLink(ev)).toBeNull();
  });
});
