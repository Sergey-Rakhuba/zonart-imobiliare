#!/bin/bash
# ZONART на своём сервере (Hetzner, Ubuntu 24.04). Запускается на сервере от root из папки сайта (/opt/zonart).
# С Mac всё это вызывает ZONART.command → «Сервер Hetzner», вручную запускать не обязательно.
#
#   server.sh install <домен> <email-админа>   первая установка (или смена домена): .env, запуск, HTTPS, копии по ночам
#   server.sh update                            пересобрать и перезапустить после загрузки нового кода
#   server.sh import-neon                       перенести базу из Neon (строка подключения — в stdin, первой строкой)
#   server.sh backup                            резервная копия базы сейчас (по ночам — автоматически)
#   server.sh restore <файл.dump>               восстановить базу из резервной копии
#   server.sh status | logs
set -euo pipefail
cd "$(dirname "$0")/../.."
APP_DIR="$(pwd -P)"

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; N=$'\033[0m'; else B=; G=; Y=; R=; N=; fi
say()  { printf '%s\n' "$*"; }
ok()   { printf '%s✔%s %s\n' "$G" "$N" "$*"; }
warn() { printf '%s!%s %s\n' "$Y" "$N" "$*"; }
die()  { printf '%s✖ %s%s\n' "$R" "$*" "$N" >&2; exit 1; }
step() { printf '\n%s▸ %s%s\n' "$B" "$*" "$N"; }

[ "$(id -u)" = 0 ] || die "Запустите от root"
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"
compose() { docker compose "$@"; }

env_get() { [ -f .env ] && sed -n "s/^$1=//p" .env | tail -n 1; }
env_set() {
  touch .env; chmod 600 .env
  if grep -q "^$1=" .env; then
    local tmp; tmp="$(mktemp)"; awk -v k="$1" -v v="$2" 'BEGIN{FS=OFS="="} $1==k{print k"="v; next} {print}' .env > "$tmp" && cat "$tmp" > .env && rm -f "$tmp"
  else
    printf '%s=%s\n' "$1" "$2" >> .env
  fi
}
rand() { tr -dc "$1" </dev/urandom | head -c "$2" || true; }

# ---------- том с данными ----------
data_dir() {
  local d; d="$(env_get DATA_DIR)"
  if [ -z "$d" ]; then
    d="${ZONART_DATA_DIR:-}"
    if [ -z "$d" ]; then
      local m; m="$(find /mnt -maxdepth 1 -name 'HC_Volume_*' -type d 2>/dev/null | head -n 1)"
      [ -n "$m" ] && mountpoint -q "$m" && d="$m/zonart"
    fi
  fi
  [ -n "$d" ] || die "Не найден том Hetzner (/mnt/HC_Volume_…). Создайте Volume 300 ГБ с автомонтированием и подключите к серверу."
  echo "$d"
}

tune_postgres() {
  local mem; mem=$(( $(awk '/MemTotal/ {print $2}' /proc/meminfo) / 1024 ))
  local sb=$(( mem / 4 )); [ "$sb" -gt 8192 ] && sb=8192
  local mm=$(( mem / 16 )); [ "$mm" -gt 2048 ] && mm=2048
  env_set PG_SHARED_BUFFERS "${sb}MB"
  env_set PG_EFFECTIVE_CACHE "$(( mem * 7 / 10 ))MB"
  env_set PG_MAINTENANCE_MEM "${mm}MB"
}

wait_app() {
  local i
  for i in $(seq 1 90); do
    if compose exec -T app node -e "fetch('http://127.0.0.1:8080/healthz').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" >/dev/null 2>&1; then
      ok "Сайт запустился"; return 0
    fi
    sleep 2
  done
  compose logs --tail 60 app || true
  die "Сайт не запустился за 3 минуты — журнал выше"
}

check_https() {
  local domain; domain="$(env_get DOMAIN)"
  step "Проверяю https://$domain (сертификат выдаётся автоматически, до 2 минут)…"
  local i
  for i in $(seq 1 "${ZONART_HTTPS_TRIES:-24}"); do
    if curl -fsS -m 10 "https://$domain/healthz" >/dev/null 2>&1; then ok "https://$domain работает"; return 0; fi
    sleep 5
  done
  local ip dns
  ip="$(hostname -I 2>/dev/null | awk '{print $1}' || true)"
  dns="$(getent ahostsv4 "$domain" 2>/dev/null | awk '{print $1; exit}' || true)"
  warn "https://$domain пока не открывается."
  if [ "$dns" != "$ip" ]; then
    say "  Домен указывает на «${dns:-ничего}», а IP сервера — $ip."
    say "  В DNS домена добавьте A-запись @ → $ip и www → $ip (в Cloudflare — серое облако «DNS only»)."
    say "  Как только DNS обновится, сертификат получится сам — повторять установку не нужно."
  else
    say "  DNS верный. Подождите пару минут и откройте сайт ещё раз; журнал: server.sh logs"
  fi
}

install_cron() {
  cat > /etc/cron.d/zonart <<CRON
# ZONART: резервная копия базы каждую ночь в 03:30
30 3 * * * root $APP_DIR/deploy/hetzner/server.sh backup >> /var/log/zonart-backup.log 2>&1
CRON
  chmod 644 /etc/cron.d/zonart
}

up() {
  step "Собираю и запускаю сайт (первый раз — 2–4 минуты)…"
  compose up -d --build --remove-orphans
  wait_app
  docker image prune -f >/dev/null 2>&1 || true
}

# ---------- команды ----------
cmd_install() {
  local domain="${1:-}" email="${2:-}"
  domain="$(printf '%s' "$domain" | tr 'A-Z' 'a-z' | sed 's#^https\?://##; s#/.*$##; s#^www\.##')"
  printf '%s' "$domain" | grep -Eq '^[a-z0-9-]+(\.[a-z0-9-]+)+$' || die "Укажите домен, например zonart.com"
  printf '%s' "$email" | grep -Eq '^[^@ ]+@[^@ ]+\.[^@ ]+$' || die "Укажите email администратора"
  command -v cloud-init >/dev/null 2>&1 && cloud-init status --wait >/dev/null 2>&1 || true
  command -v docker >/dev/null 2>&1 || die "Docker не установлен: сервер создан без Cloud config из deploy/hetzner/cloud-init.yaml"

  local dir; dir="$(data_dir)"
  mkdir -p "$dir/postgres" "$dir/backups"
  step "Настройки (.env)"
  env_set NODE_ENV production
  env_set DOMAIN "$domain"
  env_set DATA_DIR "$dir"
  env_set TRUST_PROXY 1
  env_set SEED_DEMO 0
  [ -n "$(env_get LEAD_LIMIT_PER_HOUR)" ] || env_set LEAD_LIMIT_PER_HOUR 10
  [ -n "$(env_get SESSION_SECRET)" ] || env_set SESSION_SECRET "$(rand 'a-f0-9' 64)"
  [ -n "$(env_get POSTGRES_PASSWORD)" ] || env_set POSTGRES_PASSWORD "$(rand 'A-Za-z0-9' 32)"
  local new_admin=0
  if [ -z "$(env_get ADMIN_PASSWORD)" ]; then
    env_set ADMIN_EMAIL "$email"
    env_set ADMIN_PASSWORD "Z$(rand 'A-Za-z0-9' 12)7"
    new_admin=1
    (umask 077; printf 'Сайт: https://%s\nАдминистратор: %s\nПароль: %s\n' "$domain" "$email" "$(env_get ADMIN_PASSWORD)" > /root/zonart-admin.txt)
  fi
  tune_postgres
  ok "Домен $domain, база на томе $dir"

  up
  install_cron
  ok "Резервная копия базы — каждую ночь в 03:30 ($dir/backups)"
  check_https

  if [ "$new_admin" = 1 ]; then
    step "Вход администратора (сохранён на сервере в /root/zonart-admin.txt)"
    say "  Email:  $(env_get ADMIN_EMAIL)"
    say "  Пароль: $(env_get ADMIN_PASSWORD)"
    say "  После переноса базы из Neon вход будет тем же, что на старом сайте."
  else
    say "Вход первого администратора записан на сервере в /root/zonart-admin.txt"
  fi
  ok "Готово: https://$domain"
}

cmd_update() {
  [ -f .env ] || die "Сайт ещё не установлен: server.sh install <домен> <email>"
  tune_postgres
  up
  install_cron
  ok "Сайт обновлён: https://$(env_get DOMAIN)"
}

db_size() { compose exec -T db psql -U zonart -d zonart -tAc "SELECT pg_database_size('zonart')" 2>/dev/null | tr -d '[:space:]'; }
free_bytes() { df -PB1 "$1" | awk 'NR==2 {print $4}'; }

cmd_backup() {
  local dir; dir="$(env_get DATA_DIR)/backups"
  mkdir -p "$dir"
  local need; need=$(( $(db_size) * 13 / 10 ))
  local keep=7
  # Старые копии удаляются: оставляем не больше 7 и столько, чтобы новая поместилась на томе
  while :; do
    local list n; list="$(ls -1t "$dir"/zonart-*.dump 2>/dev/null || true)"
    n=$(printf '%s' "$list" | grep -c . || true)
    if [ "$n" -ge "$keep" ] || { [ "$n" -gt 1 ] && [ "$(free_bytes "$dir")" -lt "$need" ]; }; then
      rm -f "$(printf '%s\n' "$list" | tail -n 1)"; continue
    fi
    break
  done
  [ "$(free_bytes "$dir")" -ge "$need" ] || die "На томе мало места для копии ($(( need / 1024 / 1024 )) МБ). Увеличьте том в Hetzner."
  local f; f="$dir/zonart-$(date +%Y-%m-%d-%H%M).dump"
  compose exec -T db pg_dump -U zonart -d zonart -Fc -Z 1 > "$f.tmp"
  mv "$f.tmp" "$f"
  chmod 600 "$f"
  ok "Резервная копия: $f ($(du -h "$f" | cut -f1))"
}

counts_sql="SELECT (SELECT count(*) FROM users)||' '||(SELECT count(*) FROM listings)||' '||(SELECT count(*) FROM listing_photos)||' '||(SELECT count(*) FROM audit_logs)"

restore_from() { # $1 — откуда; останавливает сайт и создаёт пустую базу
  step "Восстанавливаю базу ($1)…"
  compose stop app >/dev/null
  compose exec -T db psql -U zonart -d postgres -v ON_ERROR_STOP=1 -q \
    -c "DROP DATABASE IF EXISTS zonart WITH (FORCE)" -c "CREATE DATABASE zonart OWNER zonart" >/dev/null
}

after_restore() {
  compose start app >/dev/null
  wait_app
  local c; c="$(compose exec -T db psql -U zonart -d zonart -tAc "$counts_sql" | tr -d '\r')"
  set -- $c
  ok "Пользователей: $1, объектов: $2, фото: $3, записей журнала: $4"
  local broken; broken="$(compose exec -T db psql -U zonart -d zonart -tAc 'SELECT count(*) FROM audit_verify()' 2>/dev/null | tr -d '[:space:]')"
  [ "$broken" = "0" ] && ok "Журнал событий цел (проверка цепочки)" || warn "Проверка журнала: $broken проблем"
}

cmd_import_neon() {
  [ -f .env ] || die "Сначала установите сайт: server.sh install <домен> <email>"
  local url; IFS= read -r url || true
  url="$(printf '%s' "$url" | tr -d '\r' | sed "s/^psql //; s/^'//; s/'$//")"
  printf '%s' "$url" | grep -Eq '^postgres(ql)?://' || die "Нужна строка подключения Neon вида postgresql://…"
  url="$(printf '%s' "$url" | sed 's/-pooler\././')" # pg_dump — только через прямое подключение
  step "Проверяю подключение к Neon…"
  local src; src="$(printf '%s\n' "$url" | compose exec -T db sh -c 'read -r U; psql "$U" -tAc "$0"' "$counts_sql" 2>&1 | tr -d '\r')" \
    || die "Не удалось подключиться к Neon: $src"
  set -- $src
  ok "В Neon: пользователей $1, объектов $2, фото $3, записей журнала $4"
  if [ "$(compose exec -T db psql -U zonart -d zonart -tAc 'SELECT count(*) FROM listings' 2>/dev/null | tr -d '[:space:]')" != "0" ]; then
    cmd_backup
  fi
  restore_from "из Neon, может занять несколько минут"
  local out
  out="$(printf '%s\n' "$url" | compose exec -T db sh -c 'read -r U; pg_dump "$U" -Fc -Z 0 --no-owner --no-acl | pg_restore -U zonart -d zonart --no-owner --no-acl' 2>&1)" || true
  [ -n "$out" ] && printf '%s\n' "$out" | tail -n 5 | sed 's/^/  /'
  after_restore
}

cmd_restore() {
  local f="${1:-}"
  [ -f "$f" ] || die "Файл не найден: $f (копии: $(env_get DATA_DIR)/backups)"
  restore_from "$(basename "$f")"
  compose exec -T db pg_restore -U zonart -d zonart --no-owner --no-acl < "$f" || warn "pg_restore сообщил о предупреждениях"
  after_restore
}

cmd_status() {
  compose ps
  local dir; dir="$(env_get DATA_DIR)"
  say ""
  say "Сайт:        https://$(env_get DOMAIN)"
  say "База:        $(( $(db_size) / 1024 / 1024 )) МБ"
  say "Том:         $(df -h "$dir" | awk 'NR==2 {print $3" занято из "$2", свободно "$4}')"
  say "Копия:       $(ls -1t "$dir"/backups/zonart-*.dump 2>/dev/null | head -n 1 || echo 'ещё нет')"
  say "Память:      $(free -h | awk '/Mem:/ {print $3" из "$2}')"
}

case "${1:-}" in
  install) shift; cmd_install "$@" ;;
  update) cmd_update ;;
  import-neon) cmd_import_neon ;;
  backup) cmd_backup ;;
  restore) shift; cmd_restore "$@" ;;
  status) cmd_status ;;
  logs) compose logs --tail "${2:-200}" app caddy ;;
  *) sed -n '2,12p' "$0"; exit 1 ;;
esac
