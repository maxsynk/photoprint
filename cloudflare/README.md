# Cloudflare Photo Print

O frontend revisado exige o Worker revisado. Publique o Worker antes de ativar o frontend no GitHub Pages.

1. Entre na conta Cloudflare que possui o Worker Photo Print e seus recursos D1 e R2. Faça backup do banco e do bucket.
2. Copie `wrangler.toml.example` para `wrangler.toml` e preencha os recursos existentes do Photo Print. Ajuste ALLOWED_ORIGINS ao domínio real do frontend, sem o caminho do repositório.
3. Confira a estrutura do banco existente. A migração pressupõe as tabelas eventos e fotos. Se copias_extras já existir, retire apenas a instrução ALTER TABLE de uma cópia da migração. Execute a migração uma vez. schema-base.sql destina-se somente a banco novo.
4. Configure os segredos ADMIN_PASSWORD e OPERATOR_PASSWORD com senhas distintas de pelo menos 12 caracteres e SESSION_SECRET com segredo aleatório de pelo menos 32 caracteres usando wrangler secret put. Nunca os inclua no Git.
5. Publique worker.js com a configuração correta e confirme a URL. Atualize pp-config.js se a URL for diferente. Teste login, eventos, captura, galeria e impressão antes de publicar o frontend.
