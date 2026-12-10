#!/usr/bin/env bash
# Sobe o servidor em porta temporária com banco temporário e bate nas rotas públicas.
set -euo pipefail
cd "$(dirname "$0")/.."

TMP=$(mktemp -d)
PORT=${SMOKE_PORT:-$(node -e 'const s=require("net").createServer();s.listen(0,()=>{console.log(s.address().port);s.close()})')}
export PORT DB_PATH="$TMP/mapa.sqlite" UPLOAD_DIR="$TMP/uploads" ADMIN_PASSWORD="smoke-$RANDOM" HOST=127.0.0.1 SEED=1   # smoke usa os dados de exemplo

node src/server.js >"$TMP/server.log" 2>&1 &
PID=$!
trap 'kill $PID 2>/dev/null || true; rm -rf "$TMP"' EXIT

BASE="http://127.0.0.1:$PORT"
for _ in $(seq 1 50); do curl -fs "$BASE/healthz" >/dev/null 2>&1 && break; sleep 0.1; done

fail=0
check() { # check <status esperado> <caminho>
  local code
  code=$(curl -s --path-as-is -o /dev/null -w '%{http_code}' "$BASE$2")
  if [ "$code" = "$1" ]; then echo "ok   $code $2"; else echo "FAIL $code $2 (esperado $1)"; fail=1; fi
}

GSLUG=$(curl -fs "$BASE/api/groups" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].slug))')
SLUG=$(curl -fs "$BASE/api/venues" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].slug))')

check 200 /healthz
check 200 /
check 200 /cadastrar
check 200 /admin
check 200 /checkin
check 200 "/toca/$SLUG"
check 404 /toca/nao-existe
check 200 /api/config
check 200 /api/modalities
check 200 /api/matches
check 200 /api/venues
check 200 "/api/venues?match=1"
check 200 "/api/venues/$SLUG"
check 200 /api/stats
check 200 "/api/municipios?q=recife"
check 200 /css/tokens.css
check 200 /js/map.js
check 200 /vendor/leaflet/leaflet.js
check 200 /assets/furia-lockup.png
check 401 /api/admin/venues
check 200 /ranking
check 200 /eu
check 200 /capitao
check 404 /c/token-invalido
check 200 /api/pins
check 200 "/api/ranking?tab=cities&mode=prop"
check 400 "/api/ranking?tab=nada"
check 401 /api/host
check 404 /api/me
check 200 /vendor/qr/qr.js
check 200 /assets/furia-icon.png
check 200 /grupos
check 200 /api/groups
check 200 "/api/groups?tipo=idioma"
check 404 /g/grupo-que-nao-existe
check 302 "/g/$GSLUG"
check 200 /overlay
check 200 "/overlay?jogo=1&lado=esq"
check 200 /api/overlay
check 200 "/api/overlay?jogo=1"
check 200 /api/geo/br-ufs
check 200 /css/overlay.css
check 401 /api/admin/signals
check 401 /api/admin/groups
check 404 /vendor/../src/server.js
# Lote 4A
check 200 "/api/matches?frente=futebol"
check 200 "/api/venues?frente=esports"
check 200 "/api/stats?frente=futebol"
check 200 "/api/ranking?tab=venues&frente=esports"
check 400 "/api/ranking?tab=venues&frente=xadrez"
check 200 "/api/venues/$SLUG/ranking"
check 404 "/falar/$SLUG"
check 404 /falar/nao-existe
check 200 /perto
check 200 /js/perto.js
check 200 "/api/perto?frente=esports&lat=-23.55&lng=-46.63"
check 200 /cidade/sp/sao-paulo
check 404 /cidade/sp/nao-existe
check 200 /js/cidade.js
check 200 "/api/cidade/sp/sao-paulo?frente=esports"
check 404 /api/cidade/sp/nao-existe
check 200 /agenda/1.ics
check 200 "/agenda/1.ics?local=$SLUG"
check 404 /agenda/999.ics
check 200 "/api/overlay?frente=futebol"
check 200 "/overlay?qr=1&frente=esports"
check 404 /api/groups/nao-existe/report
check 401 /api/admin/numbers
# Lote 4B
check 200 /temporadas
check 200 /js/temporadas.js
check 200 "/api/seasons?frente=esports"
check 200 "/api/ranking?tab=venues&period=season&frente=esports"
check 200 "/api/venues/$SLUG/ranking?period=season&frente=esports"
check 200 "/api/missions?frente=esports"
check 200 /api/predictions/1
check 404 /api/predictions/999
check 404 /sorteio/1
check 404 /api/raffles/1
check 200 /js/sorteio.js
check 401 /api/admin/seasons
check 401 /api/admin/raffles
check 401 /api/admin/raffles/1.csv
check 401 /api/admin/cash
check 401 /api/admin/cash/1.csv
check 401 /api/admin/cards.csv
# Lote 4C
check 200 /caravanas
check 200 /js/caravanas.js
check 200 /js/kit.js
check 200 "/kit/$SLUG"
check 200 "/kit/$SLUG/relatorio"
check 401 "/api/kit/$SLUG"
check 401 "/api/kit/$SLUG/relatorio"
check 200 "/api/caravans?frente=esports"
check 200 "/api/caravans?uf=SP&match=1"
check 404 /caravana/999/falar
check 200 "/api/venues/$SLUG/photos"
check 404 /api/venues/nao-existe/photos
check 404 /foto/nao-existe.jpg
check 404 /uploads/mural/qualquer.jpg
check 401 /api/me/reviews
check 401 /api/admin/health
check 401 /api/admin/photos
check 401 /api/admin/caravans
check 401 /api/admin/reviews.csv
# Lote 5A
check 200 /vendor/fonts/fonts.css
check 200 /vendor/fonts/inter-400-700-latin.woff2
check 200 /assets/novorizontino-escudo.svg
# Lote 5B
check 200 /forum
check 200 /js/forum.js
check 200 /js/topico.js
check 200 /api/forum
check 200 "/api/forum?frente=esports"
check 200 "/api/forum?frente=futebol&tag=jogo"
check 400 "/api/forum?tag=nada"
check 404 /forum/t/999
check 404 /api/forum/topics/999
check 401 /api/me/forum
check 401 /api/admin/forum

# Lote 6A
TSLUG=$(curl -fs "$BASE/api/torcidas" | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s)[0].slug))')
check 301 /torcidas
check 301 /torcidas/criar
check 200 /grupos/cadastrar
check 301 /torcidas/jornada
check 200 /eventos
check 200 /api/eventos
check 200 "/api/eventos?uf=SP&jogo=cs2"
check 200 "/api/torcidas?jogo=valorant"
check 401 /api/admin/eventos
check 200 /api/torcidas
check 200 "/api/torcidas?frente=esports&organizada=1"
check 301 "/torcida/$TSLUG"
check 200 "/api/torcidas/$TSLUG"
check 404 /torcida/nao-existe
check 404 /api/torcidas/nao-existe
check 200 /js/torcidas.js
check 200 /js/torcida.js
check 200 /js/grupo-cadastrar.js
check 200 /js/jornada.js
check 200 /js/eventos.js
check 200 /js/secoes.js
check 401 /api/admin/torcidas
# Lote 6B-1: grupos em evidência, sincronização (só admin) e "quero apoiar".
check 200 "/grupos?uf=SP"
check 200 /api/groups/indices
check 200 "/api/groups?jogo=cs2&frente=esports"
check 404 /g/serie/nao-existe
check 200 /apoiar
check 200 /js/apoiar.js
check 401 /api/admin/apoios
check 401 /api/admin/atendimento
check 200 /ajuda
check 401 /api/admin/groups/sync

# Lote 6D: página de entrada em "/", mapa em /mapa, Comunidades, "Divulgar meu grupo", mídia da entrada (só admin).
check 301 "/?toca=$SLUG"
check 200 /inicio
check 200 /mapa
check 200 /api/landing
check 200 "/api/landing?frente=esports"
check 200 /js/landing.js
check 200 /comunidades
check 200 /comunidades/criar
check 200 /comunidades/trazer
check 200 /comunidades/jornada
check 200 "/comunidade/$TSLUG"
check 404 /comunidade/nao-existe
check 200 /js/grupo-divulgar.js
check 401 /api/admin/landing
check 404 /uploads/landing/nao-existe.mp4
# Lote 6E: "Quem esteve aqui" (sem token só a contagem) e lista de presença (só com link do Capitão)
check 200 "/api/venues/$SLUG/presenca/1"
check 401 /api/host/games/1/presenca
check 401 /api/host/games/1/presenca.csv
check 401 /api/admin/venues/1/games/1/presenca

# Lote 6F-2: telão e controle (cascas); dados só com admin ou link do evento; prêmios só no admin
check 200 /telao/1
check 200 /telao/1/controle
check 404 /telao/999999
check 200 /js/roleta.js
check 200 /js/telao.js
check 200 /js/telao-controle.js
check 200 /css/telao.css
check 401 /api/telao/1/tela
check 401 /api/telao/1/controle
check 401 /api/telao/1/eu
check 404 /api/me/premios
check 401 /api/admin/premios
check 401 /api/admin/premios/sorteios.csv
# Lote 6G: entrada do futebol, grupos por frente e "Leve a FURIA pro seu bar".
check 200 "/?frente=futebol"
check 200 "/api/landing?frente=futebol"
check 200 "/api/groups?frente=futebol"
check 200 "/api/groups/indices?frente=futebol"
check 200 /indicar-bar
check 200 /js/indicar-bar.js
check 200 /api/indicar-bar/cidades
check 400 "/api/indicar-bar/cidades?frente=xadrez"
check 401 /api/admin/indicacoes

if [ $fail -ne 0 ]; then echo "--- log do servidor"; cat "$TMP/server.log"; exit 1; fi
echo "smoke ok"
