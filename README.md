# FURIA Pelo Mundo 3.0

Mapa e hub da comunidade da FURIA: onde assistir os jogos com a torcida (Tocas da Pantera / Toca do Tigre), grupos de WhatsApp,
comunidades, eventos, check-in presencial, ranking, fórum, telão das watch parties com sorteio e atendimento.

Duas frentes no mesmo site: **e-sports** e **Futebol** (FURIA Novorizontino).

## Stack
- **Node.js 26+**, sem dependências de npm: servidor HTTP próprio (`src/server.js`) e banco **SQLite** pelo `node:sqlite`.
- Front sem framework (`web/`, HTML + JS + CSS). Mapa com Leaflet e ladrilhos do OpenStreetMap (trocáveis por `TILE_URL`).
- Pensado para rodar atrás de um proxy HTTPS (Caddy/Nginx) numa VPS pequena (2 núcleos aguentam um dia de jogo grande).

## Rodar local
```bash
cp .env.example .env          # preencha ADMIN_PASSWORD e PUBLIC_URL
node --env-file=.env src/server.js
# http://localhost:4330  ·  admin em /admin
```
O banco nasce **vazio** em `data/mapa.sqlite` (criado sozinho). Para ver o site com dados fictícios de exemplo: `SEED=1`.

## Testes
```bash
node --test          # 194 testes (rodam com banco em memória e dados de exemplo)
bash scripts/smoke.sh   # sobe o servidor em porta temporária e confere as rotas públicas
```

## Configuração
- Variáveis de ambiente: ver `.env.example`.
- Textos, termos, frentes, níveis, prêmios e telão: `config/*.json` (editáveis sem mexer no código).
  - `config/textos.json` → `atendimento_whatsapp_numero`: WhatsApp do botão "Falar no WhatsApp" da página `/ajuda` (vazio = sem botão).
  - `config/landing.json` → mídia da página de entrada (vazia nesta versão; suba pelo admin só mídia com autorização de imagem).
- Uploads (fotos de Toca, mídia da página de entrada): `UPLOAD_DIR` (padrão `data/uploads/`). `data/` não vai para o Git.

## Produção (resumo)
1. Node 26+, `PUBLIC_URL` com o domínio final (ex.: `https://comunidade.furia.gg`), `TRUST_PROXY=1` atrás do proxy.
2. `ADMIN_PASSWORD` forte e `CHECKIN_SECRET` (gera sozinho em `data/checkin.secret` se não vier).
3. Proxy HTTPS apontando para a porta do app; servir em subdomínio é o caminho mais simples (o front usa caminhos absolutos `/...`).
4. Backup diário do `data/mapa.sqlite` (`scripts/backup-db.cjs` faz cópia consistente com o banco ligado).
5. Integrações opcionais: SendFlow (grupos de WhatsApp) por `SENDFLOW_*`; e-mail de código por `MAIL_*` (sem remetente, a opção some).

## Privacidade (regras que o código segue e os testes cobrem)
- Telefone, e-mail, sobrenome e link de convite de grupo **nunca** saem em rota pública.
- Público vê só primeiro nome e nick. Lista de presença completa só para o Capitão/anfitrião daquela Toca e para o admin.
- Idade mínima 13 anos; menores marcados como "acompanhados".
- Senhas com scrypt + sal por pessoa; nada de senha em log.

## Estrutura
```
src/        servidor, banco e regras (store.js, groups.js, telao.js, contas.js, ...)
web/        páginas e JS do front (index = mapa, landing = página de entrada, admin, telão, ...)
config/     textos e regras editáveis
data-static/ municípios e UFs (IBGE) usados no mapa
test/       testes (node:test)
scripts/    smoke e backup do banco
```
