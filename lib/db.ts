import { createClient, type Client, type InValue, type Transaction } from "@libsql/client";
import bcrypt from "bcryptjs";
import { planejarMesclaPorNome, type TecnicoCadastro } from "./tecnico-match";

let _client: Client | null = null;

function getClient(): Client {
  if (!_client) {
    _client = createClient({
      url: process.env.TURSO_DATABASE_URL!,
      authToken: process.env.TURSO_AUTH_TOKEN,
    });
  }
  return _client;
}

// ── helpers async que substituem db.prepare().run/get/all ──

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function dbRun(sql: string, ...args: any[]) {
  const client = getClient();
  const result = await client.execute({ sql, args: args as InValue[] });
  // libsql devolve o rowid como BigInt, que NextResponse.json não consegue serializar
  // ("Do not know how to serialize a BigInt") — ids cabem com folga em number.
  const rowid = result.lastInsertRowid;
  return { lastInsertRowid: rowid === undefined ? undefined : Number(rowid), changes: result.rowsAffected };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function dbGet<T = Record<string, unknown>>(sql: string, ...args: any[]): Promise<T | undefined> {
  const client = getClient();
  const result = await client.execute({ sql, args: args as InValue[] });
  return (result.rows[0] as T | undefined);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function dbAll<T = Record<string, unknown>>(sql: string, ...args: any[]): Promise<T[]> {
  const client = getClient();
  const result = await client.execute({ sql, args: args as InValue[] });
  return result.rows as T[];
}

export async function dbExec(sql: string) {
  const client = getClient();
  await client.executeMultiple(sql);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function dbBatch(statements: { sql: string; args: any[] }[]) {
  if (statements.length === 0) return [];
  const client = getClient();
  return client.batch(
    statements.map((s) => ({ sql: s.sql, args: s.args as InValue[] })),
    "write"
  );
}

/**
 * Transação interativa de escrita: tudo ou nada. Usada quando uma escrita depende
 * do resultado da anterior (ex.: alocar vários equipamentos e desistir se um falhar).
 * Se `fn` lançar, faz rollback e repassa o erro.
 */
export async function dbTransaction<T>(fn: (tx: Transaction) => Promise<T>): Promise<T> {
  const tx = await getClient().transaction("write");
  try {
    const r = await fn(tx);
    await tx.commit();
    return r;
  } catch (err) {
    await tx.rollback().catch(() => {});
    throw err;
  } finally {
    tx.close();
  }
}

// ── inicialização do schema (chamada uma vez) ──

let _initialized = false;

export async function initDB() {
  if (_initialized) return;
  _initialized = true;

  await dbExec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  username TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS eventos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  numero TEXT UNIQUE NOT NULL,
  nome TEXT NOT NULL,
  data TEXT NOT NULL,
  cidade TEXT,
  uf TEXT,
  qtd_celulares INTEGER DEFAULT 0,
  dias_entrega INTEGER DEFAULT 0,
  qtd_atletas INTEGER DEFAULT 0,
  nivel TEXT,
  data_entrega TEXT,
  hora_entrega TEXT,
  status TEXT DEFAULT 'pendente',
  observacoes TEXT,
  url_gestao TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS tecnicos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  telefone TEXT,
  ativo INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT UNIQUE NOT NULL,
  ativo INTEGER DEFAULT 1,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS evento_tecnicos (
  evento_id INTEGER NOT NULL,
  tecnico_id INTEGER NOT NULL,
  PRIMARY KEY (evento_id, tecnico_id),
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE,
  FOREIGN KEY (tecnico_id) REFERENCES tecnicos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS evento_produtos (
  evento_id INTEGER NOT NULL,
  produto_id INTEGER NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (evento_id, produto_id),
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE,
  FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS settings (
  chave TEXT PRIMARY KEY,
  valor TEXT
);

CREATE TABLE IF NOT EXISTS sync_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  status TEXT NOT NULL,
  mensagem TEXT,
  eventos_encontrados INTEGER DEFAULT 0,
  eventos_kit INTEGER DEFAULT 0,
  eventos_importados INTEGER DEFAULT 0,
  iniciado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  finalizado_em TEXT
);

CREATE TABLE IF NOT EXISTS bases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT UNIQUE NOT NULL,
  uf TEXT NOT NULL,
  ordem INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS estoque_base (
  base_id INTEGER NOT NULL,
  produto_id INTEGER NOT NULL,
  quantidade INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (base_id, produto_id),
  FOREIGN KEY (base_id) REFERENCES bases(id) ON DELETE CASCADE,
  FOREIGN KEY (produto_id) REFERENCES produtos(id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS evento_kits (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  descricao TEXT,
  imagem_path TEXT,
  ordem INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE
);

-- Inventário individual por patrimônio (substitui celulares_chip, que fica como legado).
-- status: disponivel | alocado (separado p/ prova) | em_campo (saiu) | manutencao.
-- "alocado" sempre tem evento_id; "em_campo" tem saida_em (evento_id some se a prova for apagada).
CREATE TABLE IF NOT EXISTS equipamentos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL,
  patrimonio TEXT NOT NULL,
  numero_chip TEXT,
  operadora TEXT,
  numero_serie TEXT,
  base_id INTEGER,
  evento_id INTEGER,
  status TEXT NOT NULL DEFAULT 'disponivel',
  observacao TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (base_id) REFERENCES bases(id) ON DELETE SET NULL,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE SET NULL
);
-- Patrimônio único sem diferenciar maiúsculas/minúsculas
CREATE UNIQUE INDEX IF NOT EXISTS idx_equipamentos_patrimonio ON equipamentos(patrimonio COLLATE NOCASE);
CREATE INDEX IF NOT EXISTS idx_equipamentos_tipo ON equipamentos(tipo);
CREATE INDEX IF NOT EXISTS idx_equipamentos_evento ON equipamentos(evento_id);
CREATE INDEX IF NOT EXISTS idx_equipamentos_status ON equipamentos(status);

-- Último valor que veio do Gestão por produto da prova: separa o que o usuário editou
-- no card Produtos (sync não mexe) do que segue o Gestão (ver lib/sync-quantidades.ts).
CREATE TABLE IF NOT EXISTS evento_produtos_gestao (
  evento_id INTEGER NOT NULL,
  produto_id INTEGER NOT NULL,
  quantidade INTEGER NOT NULL,
  PRIMARY KEY (evento_id, produto_id)
);

-- Link de acesso do técnico (cria a própria senha). Só o hash do código; 7 dias, uso único.
CREATE TABLE IF NOT EXISTS convites_tecnico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tecnico_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expira_em TEXT NOT NULL,
  usado_em TEXT,
  criado_por TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_convites_tecnico_tecnico ON convites_tecnico(tecnico_id);

-- Link de senha do usuário do escritório: uso único, vale 24h (só o hash do código)
CREATE TABLE IF NOT EXISTS convites_usuario (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  expira_em TEXT NOT NULL,
  usado_em TEXT,
  criado_por TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_convites_usuario_user ON convites_usuario(user_id);

-- Aba Telão: arte cobrada do cliente e telão pronto (1 linha por prova; o sync não mexe)
CREATE TABLE IF NOT EXISTS telao_status (
  evento_id INTEGER PRIMARY KEY,
  arte_cobrada_em TEXT,
  arte_cobrada_por TEXT,
  pronto_em TEXT,
  pronto_por TEXT,
  obs TEXT,
  obs_em TEXT,
  obs_por TEXT
);

-- Aba Envios: provas cujo material + números alguém (ex.: o ajudante do Rio) manda para o
-- técnico. A linha existir = a prova está na lista. endereco = endereço desta entrega
-- (em branco usa o do cadastro do técnico). O sync não mexe.
CREATE TABLE IF NOT EXISTS envio_status (
  evento_id INTEGER PRIMARY KEY,
  data_envio TEXT,
  endereco TEXT,
  material_em TEXT,
  material_por TEXT,
  numeros_em TEXT,
  numeros_por TEXT,
  devolvido_em TEXT,
  devolvido_por TEXT,
  obs TEXT,
  obs_em TEXT,
  obs_por TEXT,
  criado_em TEXT,
  criado_por TEXT
);

-- Alertas do escritório (sino): técnico confirmou recebimento/devolução do material
CREATE TABLE IF NOT EXISTS alertas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL,
  evento_id INTEGER,
  tecnico_id INTEGER,
  mensagem TEXT NOT NULL,
  criado_em TEXT NOT NULL,
  lido_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_alertas_criado ON alertas(criado_em);

CREATE TABLE IF NOT EXISTS equipamento_historico (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipamento_id INTEGER NOT NULL,
  evento_id INTEGER,
  evento_ref TEXT,
  acao TEXT NOT NULL,
  observacao TEXT,
  usuario TEXT,
  criado_em TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (equipamento_id) REFERENCES equipamentos(id) ON DELETE CASCADE,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_equipamento_historico_equip ON equipamento_historico(equipamento_id);

CREATE TABLE IF NOT EXISTS celulares_chip (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  apelido TEXT,
  numero TEXT,
  operadora TEXT,
  identificador TEXT,
  base_id INTEGER,
  evento_id INTEGER,
  observacao TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (base_id) REFERENCES bases(id) ON DELETE SET NULL,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS equipamentos_alugados (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  tipo TEXT NOT NULL,
  identificador TEXT,
  fornecedor TEXT,
  evento_id INTEGER,
  observacao TEXT,
  data_inicio TEXT,
  data_fim TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS evento_itens_gestao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  quantidade REAL NOT NULL DEFAULT 0,
  unidade TEXT,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_evento_itens_gestao_evento_id ON evento_itens_gestao(evento_id);

CREATE TABLE IF NOT EXISTS evento_equipe_gestao (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  funcao TEXT,
  cpf_prefixo TEXT,
  FOREIGN KEY (evento_id) REFERENCES eventos(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_evento_equipe_gestao_evento_id ON evento_equipe_gestao(evento_id);

CREATE TABLE IF NOT EXISTS staff_devices (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  uuid TEXT UNIQUE NOT NULL,
  secure_token TEXT NOT NULL,
  nome TEXT NOT NULL,
  patrimonio TEXT,
  modelo TEXT,
  telefone TEXT,
  imei TEXT,
  observacoes TEXT,
  status TEXT NOT NULL DEFAULT 'disponivel',
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_staff_devices_uuid ON staff_devices(uuid);

CREATE TABLE IF NOT EXISTS staff_assignments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_id INTEGER,
  device_id INTEGER NOT NULL,
  colaborador TEXT NOT NULL,
  funcao TEXT,
  observacao TEXT,
  inicio TEXT DEFAULT CURRENT_TIMESTAMP,
  fim TEXT,
  tempo_total INTEGER,
  created_by TEXT,
  ip TEXT,
  navegador TEXT,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP,
  updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (event_id) REFERENCES eventos(id) ON DELETE SET NULL,
  FOREIGN KEY (device_id) REFERENCES staff_devices(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_device ON staff_assignments(device_id);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_abertos ON staff_assignments(device_id, fim);
CREATE INDEX IF NOT EXISTS idx_staff_assignments_event ON staff_assignments(event_id);

-- Prova com mais de um técnico: qual técnico pegou cada celular (um técnico por celular na prova)
CREATE TABLE IF NOT EXISTS staff_celular_tecnico (
  evento_id INTEGER NOT NULL,
  equipamento_id INTEGER NOT NULL,
  tecnico_id INTEGER NOT NULL,
  pego_em TEXT NOT NULL,
  PRIMARY KEY (evento_id, equipamento_id)
);
CREATE INDEX IF NOT EXISTS idx_staff_celular_tecnico_tec ON staff_celular_tecnico(evento_id, tecnico_id);

-- Conferência diária (ativada por prova): OK/problema do técnico em cada celular, por dia (YYYY-MM-DD em Brasília)
CREATE TABLE IF NOT EXISTS staff_conferencia (
  evento_id INTEGER NOT NULL,
  data TEXT NOT NULL,
  equipamento_id INTEGER NOT NULL,
  tecnico_id INTEGER,
  status TEXT NOT NULL,
  obs TEXT,
  em TEXT NOT NULL,
  PRIMARY KEY (evento_id, data, equipamento_id)
);

-- Cadastro do staff por link público (1 link por prova). O token só permite enviar o cadastro, nunca ler a lista.
CREATE TABLE IF NOT EXISTS staff_cadastro_link (
  evento_id INTEGER PRIMARY KEY,
  token TEXT NOT NULL UNIQUE,
  pedir_setor INTEGER NOT NULL DEFAULT 0,
  pedir_pelotao INTEGER NOT NULL DEFAULT 0,
  setores TEXT,
  fechado INTEGER NOT NULL DEFAULT 0,
  criado_em TEXT NOT NULL,
  criado_por TEXT
);
CREATE TABLE IF NOT EXISTS staff_cadastro_pessoas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  nome TEXT NOT NULL,
  cpf TEXT NOT NULL,
  setor TEXT,
  pelotao TEXT,
  criado_em TEXT NOT NULL,
  UNIQUE (evento_id, cpf)
);
-- Celulares da Chronomax que a pessoa pegou (número digitado por ela); devolvido_em nulo = está com ela
CREATE TABLE IF NOT EXISTS staff_cadastro_celulares (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  pessoa_id INTEGER NOT NULL,
  celular TEXT NOT NULL,
  pego_em TEXT NOT NULL,
  devolvido_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_staff_cadastro_celulares_evento ON staff_cadastro_celulares(evento_id);
-- Técnicos que o escritório liberou para ver a lista (além disso precisam estar escalados na prova)
CREATE TABLE IF NOT EXISTS staff_cadastro_tecnico (
  evento_id INTEGER NOT NULL,
  tecnico_id INTEGER NOT NULL,
  PRIMARY KEY (evento_id, tecnico_id)
);

CREATE TABLE IF NOT EXISTS staff_audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario TEXT,
  acao TEXT NOT NULL,
  detalhes TEXT,
  ip TEXT,
  navegador TEXT,
  data_hora TEXT DEFAULT CURRENT_TIMESTAMP,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_staff_audit_data ON staff_audit_logs(data_hora);

-- Aba Treinamento do portal: vídeos (link do YouTube/Drive) e quem já assistiu
CREATE TABLE IF NOT EXISTS treinamento_videos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  titulo TEXT NOT NULL,
  descricao TEXT,
  categoria TEXT,
  url TEXT NOT NULL,
  ordem INTEGER DEFAULT 0,
  created_at TEXT DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS treinamento_assistidos (
  video_id INTEGER NOT NULL,
  tecnico_id INTEGER NOT NULL,
  assistido_em TEXT DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (video_id, tecnico_id),
  FOREIGN KEY (video_id) REFERENCES treinamento_videos(id) ON DELETE CASCADE,
  FOREIGN KEY (tecnico_id) REFERENCES tecnicos(id) ON DELETE CASCADE
);

-- Correção de "quantos vieram" de cada item: o técnico pede (com explicação), o escritório aprova/recusa
CREATE TABLE IF NOT EXISTS correcoes_quantidade (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  evento_id INTEGER NOT NULL,
  tecnico_id INTEGER NOT NULL,
  produto_id INTEGER NOT NULL,
  qtd_antes INTEGER NOT NULL,
  qtd_pedida INTEGER NOT NULL,
  explicacao TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pendente',
  motivo TEXT,
  criado_em TEXT NOT NULL,
  decidido_em TEXT
);
CREATE INDEX IF NOT EXISTS idx_correcoes_evento ON correcoes_quantidade(evento_id);

-- Celulares alugados que já voltaram para a locadora (saem do inventário, fica só este registro)
CREATE TABLE IF NOT EXISTS alugados_devolvidos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  patrimonio TEXT NOT NULL,
  tipo TEXT NOT NULL,
  numero_serie TEXT,
  modelo TEXT,
  locadora TEXT,
  devolver_ate TEXT,
  cadastrado_em TEXT,
  devolvido_em TEXT NOT NULL,
  devolvido_por TEXT
);

-- Rastreio dos celulares (app Android): um aparelho pareado por patrimônio + última posição
CREATE TABLE IF NOT EXISTS rastreio_aparelhos (
  equipamento_id INTEGER PRIMARY KEY,
  codigo_hash TEXT,
  codigo_criado_em TEXT,
  token_hash TEXT,
  ativado_em TEXT,
  modelo TEXT,
  versao_app TEXT,
  ultimo_sinal_em TEXT,
  ultimo_tipo TEXT,
  ultimo_ponto_em TEXT,
  ultimo_ligou_em TEXT,
  ultimo_desligou_em TEXT,
  lat REAL,
  lng REAL,
  precisao REAL,
  posicao_em TEXT,
  bateria INTEGER,
  carregando INTEGER,
  FOREIGN KEY (equipamento_id) REFERENCES equipamentos(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_rastreio_token ON rastreio_aparelhos(token_hash);
-- Histórico (ligou / periódico / desligou), guardado por 90 dias
CREATE TABLE IF NOT EXISTS rastreio_pontos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  equipamento_id INTEGER NOT NULL,
  tipo TEXT NOT NULL,
  em TEXT NOT NULL,
  lat REAL,
  lng REAL,
  precisao REAL,
  bateria INTEGER,
  carregando INTEGER,
  recebido_em TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_rastreio_pontos_eq ON rastreio_pontos(equipamento_id, em);
  `);

  // ── Migrations (ALTER TABLE) ──

  async function colExiste(tab: string, col: string): Promise<boolean> {
    const rows = await dbAll<{ name: string }>(`PRAGMA table_info(${tab})`);
    return rows.some((c) => c.name === col);
  }

  const migrations: [string, string, string][] = [
    ["produtos", "quantidade_estoque", "ALTER TABLE produtos ADD COLUMN quantidade_estoque INTEGER DEFAULT 0"],
    ["eventos", "local_entrega", "ALTER TABLE eventos ADD COLUMN local_entrega TEXT"],
    ["eventos", "base1_ok", "ALTER TABLE eventos ADD COLUMN base1_ok INTEGER DEFAULT 0"],
    ["eventos", "base_final_ok", "ALTER TABLE eventos ADD COLUMN base_final_ok INTEGER DEFAULT 0"],
    ["eventos", "base1_ok_em", "ALTER TABLE eventos ADD COLUMN base1_ok_em TEXT"],
    ["eventos", "base_final_ok_em", "ALTER TABLE eventos ADD COLUMN base_final_ok_em TEXT"],
    ["equipamentos_alugados", "quantidade", "ALTER TABLE equipamentos_alugados ADD COLUMN quantidade INTEGER DEFAULT 1"],
    ["celulares_chip", "quantidade", "ALTER TABLE celulares_chip ADD COLUMN quantidade INTEGER DEFAULT 1"],
    ["eventos", "briefing_data", "ALTER TABLE eventos ADD COLUMN briefing_data TEXT"],
    ["eventos", "briefing_hora", "ALTER TABLE eventos ADD COLUMN briefing_hora TEXT"],
    ["eventos", "datas_horarios_retirada", "ALTER TABLE eventos ADD COLUMN datas_horarios_retirada TEXT"],
    ["eventos", "endereco_retirada", "ALTER TABLE eventos ADD COLUMN endereco_retirada TEXT"],
    ["eventos", "avisos_retirada", "ALTER TABLE eventos ADD COLUMN avisos_retirada TEXT"],
    ["eventos", "obs_retirada", "ALTER TABLE eventos ADD COLUMN obs_retirada TEXT"],
    ["eventos", "cronograma_evento", "ALTER TABLE eventos ADD COLUMN cronograma_evento TEXT"],
    ["eventos", "passo_a_passo_kits", "ALTER TABLE eventos ADD COLUMN passo_a_passo_kits TEXT"],
    ["eventos", "entrega_locais_separados", "ALTER TABLE eventos ADD COLUMN entrega_locais_separados TEXT"],
    ["eventos", "qtd_roteadores", "ALTER TABLE eventos ADD COLUMN qtd_roteadores INTEGER DEFAULT 0"],
    ["eventos", "qtd_celulares_grupo_online", "ALTER TABLE eventos ADD COLUMN qtd_celulares_grupo_online INTEGER DEFAULT 0"],
    ["eventos", "qtd_celulares_produtos_online", "ALTER TABLE eventos ADD COLUMN qtd_celulares_produtos_online INTEGER DEFAULT 0"],
    ["eventos", "qtd_notebooks", "ALTER TABLE eventos ADD COLUMN qtd_notebooks INTEGER DEFAULT 0"],
    ["eventos", "qtd_totens", "ALTER TABLE eventos ADD COLUMN qtd_totens INTEGER DEFAULT 0"],
    ["eventos", "url_site_oficial", "ALTER TABLE eventos ADD COLUMN url_site_oficial TEXT"],
    ["eventos", "links_evento", "ALTER TABLE eventos ADD COLUMN links_evento TEXT"],
    ["eventos", "usuarios_evento", "ALTER TABLE eventos ADD COLUMN usuarios_evento TEXT"],
    // Números de peito que vão para o cliente e quem leva
    ["eventos", "numeros_vai_cliente", "ALTER TABLE eventos ADD COLUMN numeros_vai_cliente INTEGER DEFAULT 0"],
    ["eventos", "numeros_quem_leva", "ALTER TABLE eventos ADD COLUMN numeros_quem_leva TEXT"],
    ["eventos", "local_prova", "ALTER TABLE eventos ADD COLUMN local_prova TEXT"],
    ["eventos", "tipo_kit", "ALTER TABLE eventos ADD COLUMN tipo_kit TEXT"],
    ["eventos", "cliente", "ALTER TABLE eventos ADD COLUMN cliente TEXT"],
    // Último qtd_celulares vindo do Gestão (o campo "Celulares" editado à mão não é sobrescrito)
    ["eventos", "qtd_celulares_gestao", "ALTER TABLE eventos ADD COLUMN qtd_celulares_gestao INTEGER"],
    ["evento_equipe_gestao", "is_entrega_kit", "ALTER TABLE evento_equipe_gestao ADD COLUMN is_entrega_kit INTEGER DEFAULT 0"],
    ["evento_equipe_gestao", "cache_ek", "ALTER TABLE evento_equipe_gestao ADD COLUMN cache_ek INTEGER DEFAULT 0"],
    // Login do técnico (portal) — senha_hash; login tem índice único criado abaixo
    ["tecnicos", "senha_hash", "ALTER TABLE tecnicos ADD COLUMN senha_hash TEXT"],
    // Confirmação de recebimento de material pelo técnico (por item)
    ["evento_produtos", "recebido", "ALTER TABLE evento_produtos ADD COLUMN recebido INTEGER DEFAULT 0"],
    ["evento_produtos", "qtd_recebida", "ALTER TABLE evento_produtos ADD COLUMN qtd_recebida INTEGER"],
    ["evento_produtos", "recebido_em", "ALTER TABLE evento_produtos ADD COLUMN recebido_em TEXT"],
    // Retorno dos acessórios (conferido no escritório): quantos voltaram, quando, quem e o que foi descontado da base
    ["evento_produtos", "qtd_devolvida", "ALTER TABLE evento_produtos ADD COLUMN qtd_devolvida INTEGER"],
    ["evento_produtos", "devolucao_em", "ALTER TABLE evento_produtos ADD COLUMN devolucao_em TEXT"],
    ["evento_produtos", "devolucao_por", "ALTER TABLE evento_produtos ADD COLUMN devolucao_por TEXT"],
    ["evento_produtos", "devolucao_obs", "ALTER TABLE evento_produtos ADD COLUMN devolucao_obs TEXT"],
    ["evento_produtos", "descontado", "ALTER TABLE evento_produtos ADD COLUMN descontado INTEGER DEFAULT 0"],
    // Função e data/hora da atribuição do técnico de entrega de kit ao evento
    ["evento_tecnicos", "funcao", "ALTER TABLE evento_tecnicos ADD COLUMN funcao TEXT"],
    ["evento_tecnicos", "atribuido_em", "ALTER TABLE evento_tecnicos ADD COLUMN atribuido_em TEXT"],
    // Portal do técnico: observação dele sobre o material e quando confirmou que recebeu tudo
    ["evento_tecnicos", "obs_recebimento", "ALTER TABLE evento_tecnicos ADD COLUMN obs_recebimento TEXT"],
    ["evento_tecnicos", "obs_em", "ALTER TABLE evento_tecnicos ADD COLUMN obs_em TEXT"],
    ["evento_tecnicos", "confirmado_em", "ALTER TABLE evento_tecnicos ADD COLUMN confirmado_em TEXT"],
    // ...e quando confirmou que devolveu todo o material (com observação da devolução)
    ["evento_tecnicos", "devolvido_em", "ALTER TABLE evento_tecnicos ADD COLUMN devolvido_em TEXT"],
    ["evento_tecnicos", "obs_devolucao", "ALTER TABLE evento_tecnicos ADD COLUMN obs_devolucao TEXT"],
    // Login individual da entrega (ex.: Master): só o próprio técnico vê no portal; não vai no book
    ["evento_tecnicos", "login_individual", "ALTER TABLE evento_tecnicos ADD COLUMN login_individual TEXT"],
    // Alerta gerado pelo sistema (ex.: retorno pendente) tem chave para não repetir
    ["alertas", "chave", "ALTER TABLE alertas ADD COLUMN chave TEXT"],
    // Equipamento alugado: volta para a locadora (Rastreio → Celulares alugados)
    ["equipamentos", "alugado", "ALTER TABLE equipamentos ADD COLUMN alugado INTEGER DEFAULT 0"],
    ["equipamentos", "locadora", "ALTER TABLE equipamentos ADD COLUMN locadora TEXT"],
    ["equipamentos", "devolver_ate", "ALTER TABLE equipamentos ADD COLUMN devolver_ate TEXT"],
    // Rastreio: o que está liberado no celular (JSON enviado pelo app 1.1+)
    ["rastreio_aparelhos", "diag", "ALTER TABLE rastreio_aparelhos ADD COLUMN diag TEXT"],
    ["rastreio_aparelhos", "diag_em", "ALTER TABLE rastreio_aparelhos ADD COLUMN diag_em TEXT"],
    // Conferência diária dos celulares ligada pelo escritório nesta prova
    ["eventos", "conferencia_diaria", "ALTER TABLE eventos ADD COLUMN conferencia_diaria INTEGER DEFAULT 0"],
    // Usuários do escritório podem ser desativados (perdem o acesso sem apagar o histórico)
    ["users", "ativo", "ALTER TABLE users ADD COLUMN ativo INTEGER DEFAULT 1"],
    // Perfil do usuário do escritório: total (tudo) ou telao (só a aba Telão)
    ["users", "perfil", "ALTER TABLE users ADD COLUMN perfil TEXT DEFAULT 'total'"],
    // Endereço do técnico (para onde vai o material na aba Envios)
    ["tecnicos", "endereco", "ALTER TABLE tecnicos ADD COLUMN endereco TEXT"],
    // Aba Envios: material devolvido pelo técnico depois da prova
    ["envio_status", "devolvido_em", "ALTER TABLE envio_status ADD COLUMN devolvido_em TEXT"],
    ["envio_status", "devolvido_por", "ALTER TABLE envio_status ADD COLUMN devolvido_por TEXT"],
    // Tipos de kit: a foto fica no banco (o disco da Vercel não guarda arquivo)
    ["evento_kits", "imagem_dados", "ALTER TABLE evento_kits ADD COLUMN imagem_dados BLOB"],
    ["evento_kits", "imagem_tipo", "ALTER TABLE evento_kits ADD COLUMN imagem_tipo TEXT"],
    // Mesma tabela para as fotos dos números de peito: categoria "kit" (padrão) ou "numero"
    ["evento_kits", "categoria", "ALTER TABLE evento_kits ADD COLUMN categoria TEXT DEFAULT 'kit'"],
    // Tutorial do portal mostrado no primeiro acesso do técnico
    ["tecnicos", "tutorial_visto_em", "ALTER TABLE tecnicos ADD COLUMN tutorial_visto_em TEXT"],
    // Aviso "o app mudou" (nome/ícone novos) já confirmado pelo técnico
    ["tecnicos", "aviso_app_visto_em", "ALTER TABLE tecnicos ADD COLUMN aviso_app_visto_em TEXT"],
    // Saída/retorno de equipamentos (status em_campo): quando saiu, quem registrou e a
    // prova "congelada" em texto — continua legível se a prova sumir do Gestão.
    ["equipamentos", "saida_em", "ALTER TABLE equipamentos ADD COLUMN saida_em TEXT"],
    ["equipamentos", "saida_por", "ALTER TABLE equipamentos ADD COLUMN saida_por TEXT"],
    ["equipamentos", "evento_ref", "ALTER TABLE equipamentos ADD COLUMN evento_ref TEXT"],
  ];

  // tem_kit precisa de backfill especial
  if (!(await colExiste("eventos", "tem_kit"))) {
    await dbRun("ALTER TABLE eventos ADD COLUMN tem_kit INTEGER DEFAULT 0");
    await dbRun("UPDATE eventos SET tem_kit = 1");
  }

  if (!(await colExiste("tecnicos", "cpf_prefixo"))) {
    await dbRun("ALTER TABLE tecnicos ADD COLUMN cpf_prefixo TEXT");
    await dbRun("CREATE INDEX IF NOT EXISTS idx_tecnicos_cpf_prefixo ON tecnicos(cpf_prefixo)");
  }
  // CPF completo (só dígitos) vindo do Sincronizar equipe — usado no TXT da nota fiscal
  if (!(await colExiste("tecnicos", "cpf"))) {
    await dbRun("ALTER TABLE tecnicos ADD COLUMN cpf TEXT");
  }
  if (!(await colExiste("tecnicos", "email"))) {
    await dbRun("ALTER TABLE tecnicos ADD COLUMN email TEXT");
  }
  if (!(await colExiste("tecnicos", "cidade"))) {
    await dbRun("ALTER TABLE tecnicos ADD COLUMN cidade TEXT");
  }
  if (!(await colExiste("tecnicos", "ultima_sync_gestao"))) {
    await dbRun("ALTER TABLE tecnicos ADD COLUMN ultima_sync_gestao TEXT");
  }
  if (!(await colExiste("tecnicos", "login"))) {
    await dbRun("ALTER TABLE tecnicos ADD COLUMN login TEXT");
    // NULLs são distintos no SQLite, então técnicos sem login não conflitam
    await dbRun("CREATE UNIQUE INDEX IF NOT EXISTS idx_tecnicos_login ON tecnicos(login)");
  }

  for (const [tab, col, sql] of migrations) {
    if (!(await colExiste(tab, col))) {
      await dbRun(sql);
    }
  }

  // ── Dedupe de técnicos com o MESMO cpf_prefixo (roda uma vez) ──
  // CPF prefixo (9 dígitos) identifica a pessoa com segurança, então é seguro mesclar.
  // Defensivo: nunca derruba o init.
  const jaDedupou = await dbGet<{ valor: string }>(
    "SELECT valor FROM settings WHERE chave = 'migr_dedupe_tecnicos_cpf_v1'"
  );
  if (!jaDedupou) {
    try {
      const grupos = await dbAll<{ keeper: number; ids: string }>(
        `SELECT MIN(id) AS keeper, GROUP_CONCAT(id) AS ids
         FROM tecnicos
         WHERE cpf_prefixo IS NOT NULL AND cpf_prefixo != ''
         GROUP BY cpf_prefixo HAVING COUNT(*) > 1`
      );
      for (const g of grupos) {
        const dups = g.ids
          .split(",")
          .map((x) => parseInt(x, 10))
          .filter((x) => x !== g.keeper);
        for (const dupId of dups) {
          const dup = await dbGet<{
            telefone: string | null;
            email: string | null;
            cidade: string | null;
            login: string | null;
            senha_hash: string | null;
          }>("SELECT telefone, email, cidade, login, senha_hash FROM tecnicos WHERE id = ?", dupId);
          // Repointa os vínculos do duplicado para o keeper, sem violar a PK
          await dbRun(
            "INSERT OR IGNORE INTO evento_tecnicos (evento_id, tecnico_id) SELECT evento_id, ? FROM evento_tecnicos WHERE tecnico_id = ?",
            g.keeper,
            dupId
          );
          await dbRun("DELETE FROM evento_tecnicos WHERE tecnico_id = ?", dupId);
          await dbRun("DELETE FROM tecnicos WHERE id = ?", dupId);
          // Completa campos vazios do keeper com os do duplicado (depois de remover o dup, sem conflito de login único)
          if (dup) {
            await dbRun(
              `UPDATE tecnicos SET
                 telefone = COALESCE(telefone, ?),
                 email = COALESCE(email, ?),
                 cidade = COALESCE(cidade, ?),
                 login = COALESCE(login, ?),
                 senha_hash = COALESCE(senha_hash, ?)
               WHERE id = ?`,
              dup.telefone,
              dup.email,
              dup.cidade,
              dup.login,
              dup.senha_hash,
              g.keeper
            );
          }
        }
      }
      await dbRun(
        "INSERT OR REPLACE INTO settings (chave, valor) VALUES ('migr_dedupe_tecnicos_cpf_v1', ?)",
        new Date().toISOString()
      );
    } catch {
      /* não bloqueia o init se o dedupe falhar */
    }
  }
  // Impede novos duplicados por CPF (NULLs são distintos no SQLite)
  try {
    await dbRun("CREATE UNIQUE INDEX IF NOT EXISTS idx_tecnicos_cpf_unico ON tecnicos(cpf_prefixo)");
  } catch {
    /* se ainda houver duplicado não resolvido, ignora a criação do índice */
  }

  // ── Mescla de técnicos duplicados pelo NOME (roda uma vez) ──
  // O sync antigo criava uma "casca" (só nome, sem CPF/telefone/acesso) quando a
  // equipe da prova vinha sem CPF — ex.: DAVID 167/198. A casca era lida no lugar
  // do cadastro real e o técnico ficava "sem telefone". Só mescla quando há UM
  // cadastro com dados no nome; casos ambíguos (2+ com dados) ficam como estão.
  const jaMesclouNome = await dbGet<{ valor: string }>(
    "SELECT valor FROM settings WHERE chave = 'migr_dedupe_tecnicos_nome_v1'"
  );
  if (!jaMesclouNome) {
    try {
      const todos = await dbAll<TecnicoCadastro>(
        "SELECT id, nome, cpf_prefixo, telefone, login, senha_hash FROM tecnicos"
      );
      for (const { keeper, dup } of planejarMesclaPorNome(todos)) {
        await dbBatch([
          {
            sql: "INSERT OR IGNORE INTO evento_tecnicos (evento_id, tecnico_id, login_individual) SELECT evento_id, ?, login_individual FROM evento_tecnicos WHERE tecnico_id = ?",
            args: [keeper, dup],
          },
          { sql: "DELETE FROM evento_tecnicos WHERE tecnico_id = ?", args: [dup] },
          {
            sql: "INSERT OR IGNORE INTO treinamento_assistidos (video_id, tecnico_id, assistido_em) SELECT video_id, ?, assistido_em FROM treinamento_assistidos WHERE tecnico_id = ?",
            args: [keeper, dup],
          },
          { sql: "DELETE FROM treinamento_assistidos WHERE tecnico_id = ?", args: [dup] },
          { sql: "UPDATE staff_celular_tecnico SET tecnico_id = ? WHERE tecnico_id = ?", args: [keeper, dup] },
          { sql: "UPDATE staff_conferencia SET tecnico_id = ? WHERE tecnico_id = ?", args: [keeper, dup] },
          { sql: "UPDATE alertas SET tecnico_id = ? WHERE tecnico_id = ?", args: [keeper, dup] },
          { sql: "DELETE FROM convites_tecnico WHERE tecnico_id = ?", args: [dup] },
          { sql: "DELETE FROM tecnicos WHERE id = ?", args: [dup] },
        ]);
      }
      await dbRun(
        "INSERT OR REPLACE INTO settings (chave, valor) VALUES ('migr_dedupe_tecnicos_nome_v1', ?)",
        new Date().toISOString()
      );
    } catch {
      /* não bloqueia o init se a mescla falhar — tenta de novo no próximo boot */
    }
  }

  // ── Seed data ──

  const hash = bcrypt.hashSync("chronomax", 10);
  await dbRun("INSERT OR IGNORE INTO users (username, password_hash, name) VALUES (?, ?, ?)", "admin", hash, "Administrador");
  await dbRun("INSERT OR IGNORE INTO users (username, password_hash, name) VALUES (?, ?, ?)", "lider", hash, "Líder");

  for (const nome of ["Notebook", "Tablet", "Celular", "Carregador", "Extensão", "Régua de energia", "Mouse", "Totem", "Roteador"]) {
    await dbRun("INSERT OR IGNORE INTO produtos (nome) VALUES (?)", nome);
  }

  await dbRun("INSERT OR IGNORE INTO bases (nome, uf, ordem) VALUES (?, ?, ?)", "Porto Alegre", "RS", 1);
  await dbRun("INSERT OR IGNORE INTO bases (nome, uf, ordem) VALUES (?, ?, ?)", "São Paulo", "SP", 2);
  await dbRun("INSERT OR IGNORE INTO bases (nome, uf, ordem) VALUES (?, ?, ?)", "Rio de Janeiro", "RJ", 3);
  await dbRun("INSERT OR IGNORE INTO bases (nome, uf, ordem) VALUES (?, ?, ?)", "Aracaju", "SE", 4);
}
