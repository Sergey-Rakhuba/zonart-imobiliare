#!/bin/bash
# ZONART — локальний сайт на Mac одним подвійним клацанням.
# Запускає Docker Desktop, піднімає сайт і базу, відкриває браузер; перезапуск, зупинка,
# журнал сервера, адреса для телефона, оновлення з нового архіву, значок на робочому столі.
#
# Пункт 11 «Сервер» — встановлення й оновлення сайту на власному сервері (netcup) через SSH, див. SERVER.md.
#
# Без меню (для значка або Терміналу): ZONART.command start | restart | stop | status | logs | open | phone | update | icon | admin | server
# Сумісний з bash 3.2 (стандартний на macOS).

set -u
cd "$(dirname "$0")" || exit 1
DIR="$(pwd -P)"
SELF="$DIR/ZONART.command"
export PATH="/usr/local/bin:/opt/homebrew/bin:/Applications/Docker.app/Contents/Resources/bin:$HOME/.docker/bin:$PATH"

# ---------- оформлення ----------
if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; D=$'\033[2m'; N=$'\033[0m'; else B=; G=; Y=; R=; D=; N=; fi
say()  { printf '%s\n' "$*"; }
ok()   { printf '%s✔%s %s\n' "$G" "$N" "$*"; }
warn() { printf '%s!%s %s\n' "$Y" "$N" "$*"; }
err()  { printf '%s✖ %s%s\n' "$R" "$*" "$N"; }
step() { printf '\n%s▸ %s%s\n' "$B" "$*" "$N"; }

env_get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1 | sed 's/^"//; s/"$//'; }
PORT="$(env_get HOST_PORT)"; PORT="${PORT:-8080}"
URL="http://localhost:$PORT"
VERSION="$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json 2>/dev/null | head -n 1)"

on_mac() { [ "$(uname -s)" = "Darwin" ]; }
open_url() { if on_mac; then open "$1"; else say "Відкрийте в браузері: $1"; fi; }

# ---------- Docker ----------
docker_installed() { command -v docker >/dev/null 2>&1 || [ -d /Applications/Docker.app ]; }

ensure_docker() {
  if ! docker_installed; then
    err "Docker Desktop не встановлено."
    say "Завантажте його (версія для Apple Silicon / M1–M4): https://www.docker.com/products/docker-desktop/"
    say "Після встановлення один раз відкрийте Docker Desktop і прийміть умови, потім запустіть ZONART знову."
    on_mac && open "https://www.docker.com/products/docker-desktop/"
    return 1
  fi
  if docker info >/dev/null 2>&1; then return 0; fi
  step "Запускаю Docker Desktop…"
  on_mac && open -g -a Docker
  say "${D}Перший запуск після перезавантаження Mac триває до хвилини. Якщо Docker щось питає — прийміть умови.${N}"
  local i=0
  while ! docker info >/dev/null 2>&1; do
    i=$((i + 1))
    if [ "$i" -gt 90 ]; then
      echo
      err "Docker не запустився за 3 хвилини."
      say "Відкрийте Docker Desktop вручну, дочекайтеся, поки значок кита вгорі перестане блимати, і спробуйте ще раз."
      return 1
    fi
    printf '.'
    sleep 2
  done
  echo
  ok "Docker працює"
}

compose() { docker compose "$@"; }

running() { compose ps --status running --services 2>/dev/null | grep -qx app; }
# з якої папки запущено сайт, що працює зараз (якщо з іншої — це інша версія)
running_dir() {
  local id; id="$(compose ps -q app 2>/dev/null | head -n 1)"
  [ -n "$id" ] && docker inspect "$id" --format '{{ index .Config.Labels "com.docker.compose.project.working_dir" }}' 2>/dev/null
}
same_dir() { [ "$(cd "$(running_dir)" 2>/dev/null && pwd -P)" = "$DIR" ]; }
healthy() { curl -fsS -m 3 "$URL/healthz" >/dev/null 2>&1; }

# ---------- налаштування (.env) ----------
rand() { LC_ALL=C tr -dc "$1" </dev/urandom 2>/dev/null | head -c "$2"; }

ensure_env() {
  [ -f .env ] && return 0
  # спершу шукаємо .env попередньої версії поруч або в ~/ZONART
  local prev
  prev="$(ls -t "$DIR"/../zonart-imobiliare-*/.env "$HOME/ZONART/.env" 2>/dev/null | grep -v "^$DIR/.env$" | head -n 1)"
  if [ -n "$prev" ] && [ -f "$prev" ]; then
    cp "$prev" .env && ok "Налаштування взято з попередньої версії: $prev"
    return 0
  fi
  if [ ! -f .env.example ]; then err "Немає файлу .env.example — архів розпаковано не повністю?"; return 1; fi
  step "Перший запуск: створюю налаштування (.env)"
  local secret pw
  secret="$(rand 'a-f0-9' 64)"
  pw="$(rand 'A-HJ-NP-Za-km-z' 8)$(rand '2-9' 4)"
  awk -v s="$secret" -v p="$pw" '
    /^SESSION_SECRET=/ { print "SESSION_SECRET=" s; next }
    /^ADMIN_EMAIL=/    { print "ADMIN_EMAIL=admin@zonart.md"; next }
    /^ADMIN_PASSWORD=/ { print "ADMIN_PASSWORD=" p; next }
    { print }' .env.example > .env
  ok "Створено .env. Адміністратор локального сайту: admin@zonart.md / $pw"
  say "${D}(пароль збережено у файлі .env у цій папці)${N}"
}

# ---------- дії ----------
port_busy_by_other() {
  on_mac || return 1
  command -v lsof >/dev/null 2>&1 || return 1
  local who
  who="$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | awk 'NR>1 {print $1}' | sort -u | tr '\n' ' ')"
  [ -n "$who" ] && ! printf '%s' "$who" | grep -qi 'docker\|vpnkit'
}

wait_site() {
  printf 'Чекаю, поки сайт відповість'
  local i=0
  while ! healthy; do
    i=$((i + 1))
    if [ "$i" -gt 90 ]; then
      echo
      err "Сайт не відповів за 3 хвилини. Останні рядки журналу сервера:"
      compose logs --tail=40 app
      return 1
    fi
    printf '.'
    sleep 2
  done
  echo
  ok "Сайт працює: $URL"
}

show_admin() {
  local e p
  e="$(env_get ADMIN_EMAIL)"; p="$(env_get ADMIN_PASSWORD)"
  [ -n "$e" ] && say "  Вхід адміністратора: ${B}$e${N}  пароль: ${B}$p${N}"
  say "  ${D}Не підходить? Меню → 10 «Скинути пароль адміністратора». Демо-агенти: agent@zonart.md / Agent2026!${N}"
}

# записує KEY=VALUE у .env (замінює рядок або додає в кінець)
env_set() {
  local tmp; tmp="$(mktemp "${TMPDIR:-/tmp}/zonart-env.XXXXXX")" || return 1
  awk -v k="$1" -v v="$2" 'BEGIN { done = 0 }
    index($0, k "=") == 1 { if (!done) print k "=" v; done = 1; next }
    { print }
    END { if (!done) print k "=" v }' .env > "$tmp" && cat "$tmp" > .env
  rm -f "$tmp"
}

# Адміністратор створюється з .env лише один раз — коли в базі ще немає жодного. Якщо .env потім змінювали
# або взяли з іншої папки, пароль у базі інший. Цей пункт записує новий пароль і в базу, і в .env.
do_admin() {
  ensure_env || return 1
  ensure_docker || return 1
  if ! { running && healthy && same_dir; }; then
    step "Спершу запускаю сайт…"
    compose up -d --build || { err "Не вдалося запустити сайт."; return 1; }
    wait_site || return 1
  fi
  local cur email pw
  cur="$(env_get ADMIN_EMAIL)"
  case "$cur" in *@*.*) ;; *) cur="admin@zonart.md" ;; esac
  printf 'Email адміністратора [%s]: ' "$cur"
  read -r email || email=""
  email="$(printf '%s' "$email" | tr -d '[:space:]')"
  [ -z "$email" ] && email="$cur"
  pw="$(rand 'A-HJ-NP-Za-km-z' 8)$(rand '2-9' 4)"
  step "Записую новий пароль у базу…"
  if ! compose exec -T -e ADMIN_EMAIL="$email" -e ADMIN_PASSWORD="$pw" app node scripts/reset-admin.js; then
    err "Не вдалося. Якщо вище «Cannot find module» — виберіть 2 «Перезапустити» і повторіть."
    return 1
  fi
  env_set ADMIN_EMAIL "$email" && env_set ADMIN_PASSWORD "$pw"
  ok "Готово. Вхід: $URL/login.html"
  say "  Логін: ${B}$email${N}"
  say "  Пароль: ${B}$pw${N}"
  say "  ${D}(збережено також у .env у цій папці; старі входи цього адміністратора закрито)${N}"
}

do_start() {
  ensure_env || return 1
  ensure_docker || return 1
  local recreate=""
  if running && healthy; then
    if same_dir; then ok "Сайт уже працює: $URL"; open_url "$URL"; return 0; fi
    warn "Зараз працює версія з іншої папки: $(running_dir)"
    say "Перемикаю на цю папку (${VERSION:-?}); дані бази спільні й збережуться."
    recreate="--force-recreate"
  fi
  if [ -z "$recreate" ] && port_busy_by_other; then
    err "Порт $PORT зайнятий іншою програмою."
    say "Закрийте її або додайте в .env рядок HOST_PORT=8090 і запустіть знову (сайт буде на http://localhost:8090)."
    return 1
  fi
  step "Запускаю сайт і базу даних (перший раз — кілька хвилин)…"
  compose up -d --build $recreate || { err "Не вдалося запустити. Текст помилки вище."; return 1; }
  wait_site || return 1
  show_admin
  open_url "$URL"
}

do_restart() {
  ensure_env || return 1
  ensure_docker || return 1
  step "Перезапускаю сайт (з перезбиранням коду; дані в базі зберігаються)…"
  compose up -d --build --force-recreate || { err "Не вдалося перезапустити."; return 1; }
  wait_site || return 1
  open_url "$URL"
}

do_stop() {
  if ! docker info >/dev/null 2>&1; then ok "Docker не запущено — сайт і так зупинено."; return 0; fi
  step "Зупиняю сайт (дані в базі зберігаються)…"
  compose down && ok "Сайт зупинено. Docker Desktop можна закрити."
}

do_status() {
  say "Версія: ${B}${VERSION:-?}${N}   Папка: $DIR"
  if ! docker info >/dev/null 2>&1; then warn "Docker не запущено"; return 0; fi
  if healthy; then ok "Сайт працює: $URL"; else warn "Сайт не відповідає на $URL"; fi
  compose ps
}

do_logs() {
  ensure_docker || return 1
  say "${D}Журнал сервера в реальному часі. Щоб вийти — Ctrl+C.${N}"
  compose logs -f --tail=100 app
}

lan_ip() { on_mac && { ipconfig getifaddr en0 2>/dev/null || ipconfig getifaddr en1 2>/dev/null; }; }

do_phone() {
  local ip; ip="$(lan_ip)"
  if [ -z "$ip" ]; then warn "Не вдалося визначити адресу Mac у мережі Wi-Fi."; return 1; fi
  say "На телефоні чи іншому комп'ютері в тій самій Wi-Fi відкрийте:"
  say "  ${B}http://$ip:$PORT${N}"
  say "${D}Якщо macOS спитає, чи дозволити вхідні з'єднання для Docker, — дозвольте.${N}"
}

do_update() {
  local zip name tmp src
  zip="$(ls -t "$HOME"/Downloads/zonart-imobiliare-*.zip 2>/dev/null | head -n 1)"
  if [ -z "$zip" ]; then warn "У «Завантаженнях» немає архіву zonart-imobiliare-*.zip."; return 1; fi
  name="$(basename "$zip" .zip)"
  say "Знайдено: ${B}$name${N}  (зараз встановлено ${VERSION:-?})"
  printf 'Встановити його в цю папку? Ваш .env і дані бази збережуться. [т/н] '
  read -r ans
  case "$ans" in т|Т|y|Y|д|Д|так|yes) ;; *) say "Скасовано."; return 0 ;; esac
  tmp="$(mktemp -d "${TMPDIR:-/tmp}/zonart.XXXXXX")" || return 1
  if ! unzip -q "$zip" -d "$tmp"; then err "Не вдалося розпакувати $zip"; rm -rf "$tmp"; return 1; fi
  src="$tmp/$name"
  if [ ! -f "$src/docker-compose.yml" ]; then err "Архів має неочікувану структуру."; rm -rf "$tmp"; return 1; fi
  rm -f "$src/.env"   # ваші налаштування ніколи не перезаписуються
  # цей файл зараз виконується: прибираємо його перед копіюванням, щоб новий ліг окремим файлом,
  # а не переписувався «на ходу» під bash, який його читає
  rm -f "$SELF"
  cp -Rp "$src/." "$DIR/" || { err "Не вдалося скопіювати файли."; rm -rf "$tmp"; return 1; }
  rm -rf "$tmp"
  ok "Файли оновлено до $name"
  # перезапуск уже новою версією лаунчера
  exec "$SELF" restart
}

do_icon() {
  on_mac || { warn "Значок створюється лише на Mac."; return 1; }
  local app="$HOME/Desktop/ZONART.app" path
  path="$(printf '%s' "$SELF" | sed 's/\\/\\\\/g; s/"/\\"/g')"
  rm -rf "$app"
  if osacompile -o "$app" \
      -e 'tell application "Terminal"' -e 'activate' \
      -e "do script quoted form of \"$path\"" -e 'end tell' >/dev/null 2>&1; then
    ok "На робочому столі з'явився значок ZONART. Подвійне клацання відкриває це меню."
  else
    err "Не вдалося створити значок."
  fi
}

# ---------- власний сервер (OVH, netcup, Hetzner — будь-який VPS з Ubuntu 24.04) ----------
# Усе виконується з цього Mac через SSH; на сервері працює deploy/server/server.sh у папці /opt/zonart.
SRV_DIR=/opt/zonart
SRV_KH="$HOME/.ssh/zonart_known_hosts"
srv_key() {
  if [ ! -f "$HOME/.ssh/zonart_server" ] && [ -f "$HOME/.ssh/zonart_hetzner" ]; then echo "$HOME/.ssh/zonart_hetzner"
  else echo "$HOME/.ssh/zonart_server"; fi
}
srv_ip() { env_get SERVER_IP; }
srv_domain() { local d; d="$(env_get SERVER_DOMAIN)"; echo "${d:-zonart-imobiliare.com}"; }
rsh() {
  ssh -i "$(srv_key)" -o IdentitiesOnly=yes -o UserKnownHostsFile="$SRV_KH" -o StrictHostKeyChecking=accept-new \
      -o ServerAliveInterval=30 -o ConnectTimeout=15 "root@$(srv_ip)" "$@"
}
yes_no() { local a; printf '%s [т/н] ' "$1"; read -r a || return 1; case "$a" in т|Т|y|Y|д|Д|так|yes) return 0 ;; *) return 1 ;; esac; }

do_srv_key() {
  local key; key="$(srv_key)"
  if [ ! -f "$key" ]; then
    mkdir -p "$HOME/.ssh" && chmod 700 "$HOME/.ssh"
    ssh-keygen -q -t ed25519 -N "" -C "zonart-mac" -f "$HOME/.ssh/zonart_server" || { err "Не вдалося створити ключ."; return 1; }
    key="$HOME/.ssh/zonart_server"
    ok "Створено SSH-ключ цього Mac: $key"
  fi
  if on_mac && pbcopy < "$key.pub"; then
    ok "Публічний ключ скопійовано в буфер обміну."
  else
    say "Публічний ключ:"; cat "$key.pub"
  fi
  say "  Під час замовлення або встановлення Ubuntu 24.04 вставте його в поле «SSH key» (Cmd+V):"
  say "  OVH — у формі замовлення VPS; netcup — SCP → Media → Images; Hetzner — Add SSH key."
  say "  ${D}Це не пароль — його можна показувати. Секретна частина лишається лише на цьому Mac.${N}"
  say "  ${D}Якщо сервер видано лише з паролем — нічого страшного: при першому підключенні меню попросить його один раз.${N}"
}

srv_ask_ip() {
  local cur ip; cur="$(srv_ip)"
  printf 'IP-адреса сервера (з листа хостера)%s: ' "${cur:+ [$cur]}"
  read -r ip || ip=""
  ip="$(printf '%s' "$ip" | tr -d '[:space:]')"; [ -z "$ip" ] && ip="$cur"
  printf '%s' "$ip" | grep -Eq '^[0-9]{1,3}(\.[0-9]{1,3}){3}$' || { err "Це не схоже на IPv4-адресу (вигляд 1.2.3.4)."; return 1; }
  [ -f .env ] || touch .env
  env_set SERVER_IP "$ip"
}

ssh_as() { # $1 — користувач; далі — аргументи ssh
  local u="$1"; shift
  ssh -i "$(srv_key)" -o IdentitiesOnly=yes -o UserKnownHostsFile="$SRV_KH" -o StrictHostKeyChecking=accept-new \
      -o ConnectTimeout=15 "$u@$(srv_ip)" "$@"
}

# OVH і хмарні образи: вхід під ubuntu, а root по SSH вимкнено. Через sudo дозволяємо root лише за цим ключем.
srv_enable_root() {
  local u="$1" pub body
  pub="$(cat "$(srv_key).pub")"; body="$(printf '%s' "$pub" | awk '{print $2}')"
  step "Дозволяю вхід root за ключем цього Mac (через $u)…"
  ssh_as "$u" -t "sudo sh -c 'mkdir -p /root/.ssh && chmod 700 /root/.ssh && f=/root/.ssh/authorized_keys && touch \$f && grep -vF \"$body\" \$f > \$f.new; echo \"$pub\" >> \$f.new && mv \$f.new \$f && chmod 600 \$f && printf \"PermitRootLogin prohibit-password\\n\" > /etc/ssh/sshd_config.d/09-zonart-root.conf && (systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true)'"
  # результат перевіряємо входом root: з'єднання могло закритися під час перезавантаження SSH
  sleep 1
  rsh -n -o BatchMode=yes true 2>/dev/null && { ok "Готово, далі — вхід root за ключем, без пароля."; return 0; }
  err "Не вдалося дозволити вхід root (sudo відмовив?)."; return 1
}

# перевіряє, що на сервер можна зайти за ключем; якщо ні — додає ключ (пароль з листа хостера вводиться один раз)
srv_connect() {
  [ -f "$(srv_key)" ] || do_srv_key || return 1
  [ -n "$(srv_ip)" ] || srv_ask_ip || return 1
  local out login
  out="$(rsh -n -o BatchMode=yes true 2>&1)" && return 0
  case "$out" in
    *"IDENTIFICATION HAS CHANGED"*|*"Host key verification failed"*)
      warn "Сервер $(srv_ip) має інший «відбиток», ніж раніше. Так буває після перевстановлення Ubuntu."
      yes_no "Ви перевстановлювали систему на сервері?" || { err "Підключення скасовано з міркувань безпеки."; return 1; }
      ssh-keygen -R "$(srv_ip)" -f "$SRV_KH" >/dev/null 2>&1
      out="$(rsh -n -o BatchMode=yes true 2>&1)" && return 0 ;;
  esac
  case "$out" in
    *"Please login as"*) # ключ доданий при замовленні, але root закритий (OVH): «Please login as the user "ubuntu"»
      login="$(printf '%s' "$out" | sed -n 's/.*login as the user "\([a-z_][a-z0-9_-]*\)".*/\1/p' | head -n 1)"
      srv_enable_root "${login:-ubuntu}"; return $? ;;
    *"Permission denied"*)
      # спершу — чи не пускає вже ubuntu за ключем (OVH з ключем у замовленні)
      if ssh_as ubuntu -n -o BatchMode=yes true >/dev/null 2>&1; then srv_enable_root ubuntu; return $?; fi
      login="$(env_get SERVER_LOGIN)"
      printf 'Логін з листа хостера: root (netcup, Hetzner) або ubuntu (OVH) [%s]: ' "${login:-root}"
      read -r out || out=""; out="$(printf '%s' "$out" | tr -d '[:space:]')"
      login="${out:-${login:-root}}"; env_set SERVER_LOGIN "$login"
      step "Додаю ключ цього Mac на сервер. Введіть пароль $login з листа хостера (символи не відображаються):"
      if ! ssh-copy-id -i "$(srv_key).pub" -o UserKnownHostsFile="$SRV_KH" -o StrictHostKeyChecking=accept-new "$login@$(srv_ip)" >/dev/null; then
        [ "$login" = root ] && { err "Не вдалося додати ключ (неправильний пароль?)."; return 1; }
        warn "Можливо, хостер вимагає спершу змінити тимчасовий пароль."
        say "  Зараз відкриється вхід: введіть пароль з листа, потім двічі новий пароль (запишіть його). З'єднання закриється саме."
        ssh -o PubkeyAuthentication=no -o UserKnownHostsFile="$SRV_KH" -o StrictHostKeyChecking=accept-new "$login@$(srv_ip)" true
        step "Ще раз додаю ключ. Введіть НОВИЙ пароль $login:"
        ssh-copy-id -i "$(srv_key).pub" -o UserKnownHostsFile="$SRV_KH" -o StrictHostKeyChecking=accept-new "$login@$(srv_ip)" >/dev/null \
          || { err "Не вдалося додати ключ."; return 1; }
      fi
      if [ "$login" = root ]; then
        rsh -n -o BatchMode=yes true 2>/dev/null && { ok "Ключ додано, далі — без пароля."; return 0; }
      else
        srv_enable_root "$login"; return $?
      fi ;;
  esac
  err "Не вдалося підключитися до $(srv_ip)."
  printf '%s\n' "$out" | tail -n 3 | sed 's/^/  /'
  say "  Перевірте IP і що сервер увімкнений у панелі хостера. Змінити IP: пункт «Встановити сайт»."
  return 1
}

# надсилає код із цієї папки на сервер; .env і дані на сервері не чіпаються
srv_push() {
  step "Надсилаю код версії ${VERSION:-?} на сервер…"
  COPYFILE_DISABLE=1 tar -czf - --exclude=./.env --exclude=./.env.local --exclude=./data --exclude=./node_modules \
      --exclude=./.git --exclude=./.neon --exclude=./dist --exclude=./release --exclude=./shots --exclude=./test-results --exclude='.DS_Store' . \
    | rsh "set -e; mkdir -p $SRV_DIR; cd $SRV_DIR; find . -mindepth 1 -maxdepth 1 ! -name .env ! -name data -exec rm -rf {} +; \
           tar -xzf - --no-same-owner --warning=no-unknown-keyword; chmod +x deploy/server/server.sh" \
    || { err "Не вдалося надіслати код."; return 1; }
  ok "Код на сервері"
}
srv_run() { rsh -t "cd $SRV_DIR && ./deploy/server/server.sh $*"; }
# ключі входу через Google з .env цього Mac — на сервер (якщо задані)
srv_sync_env() {
  local id sec; id="$(env_get GOOGLE_CLIENT_ID)"; sec="$(env_get GOOGLE_CLIENT_SECRET)"
  [ -n "$id" ] && [ -n "$sec" ] || return 0
  printf 'GOOGLE_CLIENT_ID=%s\nGOOGLE_CLIENT_SECRET=%s\n' "$id" "$sec" \
    | rsh "cd $SRV_DIR && touch .env && ./deploy/server/server.sh set-env" && ok "Вхід через Google: ключі передано на сервер"
}

do_srv_install() {
  srv_ask_ip || return 1
  local d dom email cur dns
  d="$(srv_domain)"
  printf 'Домен сайту [%s]: ' "$d"; read -r dom || dom=""
  dom="$(printf '%s' "$dom" | tr -d '[:space:]')"; [ -z "$dom" ] && dom="$d"
  env_set SERVER_DOMAIN "$dom"
  cur="$(env_get ADMIN_EMAIL)"; case "$cur" in *@zonart.md|"") cur="" ;; esac
  printf 'Email адміністратора сайту%s: ' "${cur:+ [$cur]}"; read -r email || email=""
  email="$(printf '%s' "$email" | tr -d '[:space:]')"; [ -z "$email" ] && email="$cur"
  case "$email" in *@*.*) ;; *) err "Потрібен email."; return 1 ;; esac
  dns="$(dig +short A "$dom" 2>/dev/null | tail -n 1)"
  if [ "$dns" != "$(srv_ip)" ]; then
    warn "Домен $dom зараз вказує на «${dns:-нікуди}», а не на $(srv_ip)."
    say "  Додайте в netcup CCP → Domains → $dom → DNS записи A: @ → $(srv_ip) і www → $(srv_ip)."
    say "  Встановлювати можна вже зараз — HTTPS увімкнеться сам, щойно DNS оновиться."
  fi
  srv_connect || return 1
  srv_push || return 1
  srv_run prepare || { err "Підготовка сервера не вдалася — текст помилки вище."; return 1; }
  srv_sync_env
  srv_run install "$dom" "$email" || { err "Встановлення не вдалося — текст помилки вище."; return 1; }
  say ""
  say "${D}Далі: пункт «Перенести базу з Neon», щоб на сервері з'явилися всі об'єкти й користувачі.${N}"
}

do_srv_import() {
  srv_connect || return 1
  say "Рядок підключення: console.neon.tech → проєкт → Connect → гілка production → скопіювати рядок postgresql://…"
  say "${D}Він містить пароль бази, тому під час вставки (Cmd+V) не відображається. Потім Enter.${N}"
  printf 'Рядок підключення Neon: '
  local url; read -rs url || url=""; echo
  case "$url" in *postgres*://*) ;; *) err "Це не схоже на рядок postgresql://…"; return 1 ;; esac
  yes_no "Замінити базу на сервері даними з Neon? (поточна база сервера спершу збережеться в копію)" || { say "Скасовано."; return 0; }
  printf '%s\n' "$url" | rsh "cd $SRV_DIR && ./deploy/server/server.sh import-neon"
}

do_srv_update() {
  srv_connect || return 1
  yes_no "Оновити сайт на сервері до версії ${VERSION:-?} з цієї папки?" || { say "Скасовано."; return 0; }
  srv_push || return 1
  srv_sync_env
  srv_run update
}

# відновлює базу на сервері з файлу .dump на цьому Mac (копія з Neon від Claude або завантажена пунктом 7)
do_srv_restore_file() {
  local def f name
  def="$(ls -t "$HOME"/Downloads/zonart-*.dump "$HOME/Documents/ZONART-копії"/zonart-*.dump 2>/dev/null | head -n 1)"
  say "Файл копії бази (.dump). Можна перетягнути файл у це вікно."
  printf 'Файл%s: ' "${def:+ [$(basename "$def")]}"
  read -r f || f=""
  f="$(printf '%s' "$f" | sed "s/^[[:space:]]*//; s/[[:space:]]*\$//; s/^'//; s/'\$//; s/^\"//; s/\"\$//; s/\\\\ / /g")"
  [ -z "$f" ] && f="$def"
  [ -f "$f" ] || { err "Файл не знайдено: ${f:-—}"; return 1; }
  case "$f" in *.dump) ;; *) err "Потрібен файл .dump"; return 1 ;; esac
  name="$(basename "$f")"
  srv_connect || return 1
  yes_no "Замінити базу на сервері даними з $name? (поточна база сервера спершу збережеться в копію)" || { say "Скасовано."; return 0; }
  step "Надсилаю $name на сервер…"
  scp -q -i "$(srv_key)" -o IdentitiesOnly=yes -o UserKnownHostsFile="$SRV_KH" "$f" "root@$(srv_ip):/root/zonart-upload.dump" \
    || { err "Не вдалося надіслати файл."; return 1; }
  srv_run backup || warn "Копію поточної бази зробити не вдалося — продовжую"
  srv_run restore /root/zonart-upload.dump
  rsh -n "rm -f /root/zonart-upload.dump"
}

do_srv_backup() {
  srv_connect || return 1
  srv_run backup || return 1
  local f dest; f="$(rsh -n "cd $SRV_DIR && ./deploy/server/server.sh latest-backup" | tr -d '\r')"
  [ -n "$f" ] || { err "Копію на сервері не знайдено."; return 1; }
  dest="$HOME/Documents/ZONART-копії"; mkdir -p "$dest"
  step "Завантажую копію на цей Mac…"
  scp -q -i "$(srv_key)" -o IdentitiesOnly=yes -o UserKnownHostsFile="$SRV_KH" "root@$(srv_ip):$f" "$dest/" \
    || { err "Не вдалося завантажити копію."; return 1; }
  ok "Збережено: $dest/$(basename "$f")"
  say "  ${D}Зберігайте кілька останніх копій; старі можна видаляти. Файл містить усю базу — нікому не пересилайте.${N}"
  on_mac && open "$dest"
}

srv_menu() {
  while true; do
    clear 2>/dev/null
    say "${B}ZONART — сервер${N}   ${D}$(srv_domain)${N}  ${D}$(srv_ip)${N}"
    say ""
    say "  1) SSH-ключ цього Mac (скопіювати для netcup)"
    say "  2) Встановити сайт на сервер (перший раз або змінити IP/домен)"
    say "  3) Перенести базу з Neon на сервер"
    say "  4) Оновити сайт на сервері до версії ${VERSION:-?} з цієї папки"
    say "  5) Стан сервера"
    say "  6) Журнал сайту на сервері"
    say "  7) Резервна копія зараз і завантажити на цей Mac"
    say "  8) Відкрити https://$(srv_domain)"
    say "  9) Консоль сервера (для підтримки; вихід — exit)"
    say " 10) Відновити базу на сервері з файлу .dump на цьому Mac"
    say "  0) Назад"
    printf '\nВаш вибір: '
    read -r c || return 0
    case "$c" in
      1) do_srv_key ;;
      2) do_srv_install ;;
      3) do_srv_import ;;
      4) do_srv_update ;;
      5) srv_connect && srv_run status ;;
      6) srv_connect && srv_run logs 150 ;;
      7) do_srv_backup ;;
      8) open_url "https://$(srv_domain)" ;;
      9) srv_connect && rsh ;;
      10) do_srv_restore_file ;;
      0|q|Q) return 0 ;;
      *) warn "Немає такого пункту." ;;
    esac
    printf '\nНатисніть Enter, щоб повернутися в меню сервера… '
    read -r _ || return 0
  done
}

menu() {
  while true; do
    clear 2>/dev/null
    say "${B}ZONART — локальний сайт${N}   ${D}версія ${VERSION:-?} · $DIR${N}"
    if docker info >/dev/null 2>&1 && healthy; then say "Стан: ${G}працює${N} на $URL"; else say "Стан: ${Y}зупинено${N}"; fi
    say ""
    say "  1) Запустити сайт і відкрити в браузері"
    say "  2) Перезапустити (після оновлення або якщо щось зависло)"
    say "  3) Зупинити"
    say "  4) Відкрити в браузері"
    say "  5) Адреса для телефона (та сама Wi-Fi)"
    say "  6) Журнал сервера"
    say "  7) Оновити з нового архіву в «Завантаженнях»"
    say "  8) Створити значок ZONART на робочому столі"
    say "  9) Стан і версія"
    say " 10) Скинути пароль адміністратора"
    say " 11) Сервер в Інтернеті (встановити, оновити, копії бази)"
    say "  0) Вийти"
    printf '\nВаш вибір: '
    read -r c || exit 0
    case "$c" in
      1) do_start ;;
      2) do_restart ;;
      3) do_stop ;;
      4) open_url "$URL" ;;
      5) do_phone ;;
      6) do_logs ;;
      7) do_update ;;
      8) do_icon ;;
      9) do_status ;;
      10) do_admin ;;
      11) srv_menu; continue ;;
      0|q|Q) exit 0 ;;
      *) warn "Немає такого пункту." ;;
    esac
    printf '\nНатисніть Enter, щоб повернутися в меню… '
    read -r _ || exit 0
  done
}

# файл з Інтернету macOS позначає «карантином» — знімаємо, щоб наступного разу відкривався подвійним клацанням
on_mac && xattr -d com.apple.quarantine "$SELF" >/dev/null 2>&1

case "${1:-menu}" in
  start) do_start ;;
  restart) do_restart ;;
  stop) do_stop ;;
  status) do_status ;;
  logs) do_logs ;;
  open) open_url "$URL" ;;
  phone) do_phone ;;
  update) do_update ;;
  icon) do_icon ;;
  admin) do_admin ;;
  server) srv_menu ;;
  menu) menu ;;
  *) say "Використання: $0 [start|restart|stop|status|logs|open|phone|update|icon|admin|server]"; exit 2 ;;
esac
