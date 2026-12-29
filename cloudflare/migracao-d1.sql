-- Execute uma vez no D1 de testes antes de iniciar o Worker revisado.
-- Se copias_extras já existir, omita somente o ALTER TABLE abaixo.
ALTER TABLE eventos ADD COLUMN copias_extras INTEGER NOT NULL DEFAULT 0;
CREATE TABLE IF NOT EXISTS auth_attempts (
  chave TEXT NOT NULL, janela INTEGER NOT NULL, tentativas INTEGER NOT NULL,
  PRIMARY KEY (chave, janela)
);
CREATE TABLE IF NOT EXISTS comandos (
  id TEXT PRIMARY KEY, estado TEXT NOT NULL, criado_em INTEGER NOT NULL, expira_em INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_comandos_pendentes ON comandos (estado, expira_em, criado_em);
CREATE INDEX IF NOT EXISTS idx_fotos_path ON fotos (foto_path);
CREATE TABLE IF NOT EXISTS pedidos (
  codigo TEXT PRIMARY KEY, evento_id INTEGER NOT NULL, evento_nome TEXT,
  formato TEXT, itens_json TEXT NOT NULL, total_copias INTEGER NOT NULL,
  status TEXT NOT NULL, criado_em TEXT NOT NULL
);
