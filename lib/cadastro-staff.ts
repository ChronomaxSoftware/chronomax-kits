/**
 * Cadastro do staff por link público (um link por prova): nome, CPF e celular e, se o
 * escritório ligar, setor e pelotão. Sem dependências de servidor (a tela também usa).
 */

import { hojeBR } from "./conferencia-diaria";
import { loginDeTelefone } from "./login-tecnico";
import { parseDataBR } from "./semana";

export const SETORES_PADRAO = ["PCD", "Premium", "Caixa", "Camiseta"];
export const MAX_SETORES = 30;
export const MAX_CADASTROS_PROVA = 2000;
const MAX_TEXTO = 60;

const limpar = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);

export const textoCurto = (v: unknown): string | null => limpar(v, MAX_TEXTO) || null;

/** CPF só com dígitos, se os dígitos verificadores baterem; senão null. */
export function cpfValido(v: unknown): string | null {
  const d = String(v ?? "").replace(/\D/g, "");
  if (d.length !== 11 || /^(\d)\1{10}$/.test(d)) return null;
  for (const n of [9, 10]) {
    let soma = 0;
    for (let i = 0; i < n; i++) soma += Number(d[i]) * (n + 1 - i);
    if (((soma * 10) % 11) % 10 !== Number(d[n])) return null;
  }
  return d;
}

/** Celular brasileiro: DDD + 9 dígitos começando com 9; senão null. */
export function celularValido(v: unknown): string | null {
  const d = loginDeTelefone(v);
  return d && /^[1-9]\d9\d{8}$/.test(d) ? d : null;
}

/** Máscara enquanto digita (aceita incompleto). */
export function formatarCpf(v: string): string {
  const d = v.replace(/\D/g, "").slice(0, 11);
  return d
    .replace(/^(\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3}\.\d{3})(\d)/, "$1.$2")
    .replace(/^(\d{3}\.\d{3}\.\d{3})(\d)/, "$1-$2");
}

export function formatarCelular(v: string): string {
  let d = v.replace(/\D/g, "");
  if (d.length > 11 && d.startsWith("55")) d = d.slice(2); // colou/autocompletou com +55
  d = d.slice(0, 11);
  if (d.length <= 2) return d;
  return d.length <= 7 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : `(${d.slice(0, 2)}) ${d.slice(2, 7)}-${d.slice(7)}`;
}

/** Lista de setores (um por linha ou separados por vírgula), sem repetir. */
export function normalizarSetores(v: unknown): string[] {
  const partes = Array.isArray(v) ? v : String(v ?? "").split(/[\n,;]/);
  const vistos = new Set<string>();
  const lista: string[] = [];
  for (const p of partes) {
    const t = limpar(p, MAX_TEXTO);
    if (!t || vistos.has(t.toLowerCase())) continue;
    vistos.add(t.toLowerCase());
    lista.push(t);
  }
  return lista.slice(0, MAX_SETORES);
}

export type RegrasCadastro = { pedir_setor: boolean; pedir_pelotao: boolean; setores: string[] };
export type DadosCadastro = { nome: string; cpf: string; celular: string; setor: string | null; pelotao: string | null };

export function validarCadastro(
  b: Record<string, unknown>,
  regras: RegrasCadastro
): { dados: DadosCadastro } | { erro: string } {
  const nome = limpar(b.nome, 120);
  if (nome.split(" ").length < 2 || !/\p{L}/u.test(nome)) return { erro: "Digite o nome completo (nome e sobrenome)." };
  const cpf = cpfValido(b.cpf);
  if (!cpf) return { erro: "CPF inválido. Confira os números." };
  const celular = celularValido(b.celular);
  if (!celular) return { erro: "Celular inválido. Digite o DDD e os 9 números." };
  let setor: string | null = null;
  if (regras.pedir_setor) {
    setor = textoCurto(b.setor);
    if (!setor || (regras.setores.length > 0 && !regras.setores.includes(setor))) return { erro: "Escolha o setor." };
  }
  let pelotao: string | null = null;
  if (regras.pedir_pelotao) {
    pelotao = textoCurto(b.pelotao);
    if (!pelotao) return { erro: "Informe o pelotão." };
  }
  return { dados: { nome, cpf, celular, setor, pelotao } };
}

/** O link aceita cadastro até o fim do dia da prova (horário de Brasília), se não foi fechado. */
export function motivoFechado(fechado: boolean, dataProva: string | null, agora: Date = new Date()): string | null {
  if (fechado) return "O cadastro desta prova foi encerrado. Fale com o responsável da equipe.";
  const d = parseDataBR(dataProva);
  if (!d) return null;
  const iso = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return iso < hojeBR(agora) ? "Esta prova já aconteceu e o cadastro foi encerrado." : null;
}

export function mensagemCadastro(prova: string, link: string): string {
  return `Olá! Você vai trabalhar no staff da prova ${prova}.\n\nPreencha o seu cadastro (leva menos de 1 minuto):\n${link}`;
}
