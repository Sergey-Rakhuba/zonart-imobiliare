#!/bin/bash
# ZONART — локальний сайт на Mac одним подвійним клацанням.
# Запускає Docker Desktop, піднімає сайт і базу, відкриває браузер; перезапуск, зупинка,
# журнал сервера, адреса для телефона, оновлення з нового архіву, значок на робочому столі.
#
# Без меню (для значка або Терміналу): ZONART.command start | restart | stop | status | logs | open | phone | update | icon | admin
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
  menu) menu ;;
  *) say "Використання: $0 [start|restart|stop|status|logs|open|phone|update|icon|admin]"; exit 2 ;;
esac
