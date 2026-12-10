#!/bin/bash
# ZONART на власному сервері (netcup Root Server або будь-який VPS з Ubuntu 24.04).
# Запускається на сервері від root із папки сайту (/opt/zonart).
# З Mac усе це викликає ZONART.command → «Сервер», вручну запускати не обов'язково.
#
#   server.sh prepare                           підготувати чистий сервер: Docker, фаєрвол, swap, оновлення безпеки
#   server.sh install <домен> <email-адміна>    перше встановлення (або зміна домену): .env, запуск, HTTPS, нічні копії
#   server.sh update                            перезібрати й перезапустити після завантаження нового коду
#   server.sh import-neon                       перенести базу з Neon (рядок підключення — у stdin, першим рядком)
#   server.sh backup                            резервна копія бази зараз (уночі — автоматично)
#   server.sh restore <файл.dump>               відновити базу з резервної копії
#   server.sh status | logs
set -euo pipefail
cd "$(dirname "$0")/../.."
APP_DIR="$(pwd -P)"
SELF="$APP_DIR/deploy/server/server.sh"

if [ -t 1 ]; then B=$'\033[1m'; G=$'\033[32m'; Y=$'\033[33m'; R=$'\033[31m'; N=$'\033[0m'; else B=; G=; Y=; R=; N=; fi
say()  { printf '%s\n' "$*"; }
ok()   { printf '%s✔%s %s\n' "$G" "$N" "$*"; }
warn() { printf '%s!%s %s\n' "$Y" "$N" "$*"; }
die()  { printf '%s✖ %s%s\n' "$R" "$*" "$N" >&2; exit 1; }
step() { printf '\n%s▸ %s%s\n' "$B" "$*" "$N"; }

[ "$(id -u)" = 0 ] || die "Запустіть від root"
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

# ---------- підготовка чистого сервера ----------
cmd_prepare() {
  export DEBIAN_FRONTEND=noninteractive
  step "Встановлюю Docker, фаєрвол і захист від підбору паролів (2–4 хвилини)…"
  command -v cloud-init >/dev/null 2>&1 && cloud-init status --wait >/dev/null 2>&1 || true
  local apt="apt-get -q -o DPkg::Lock::Timeout=600" # на свіжому сервері apt може бути зайнятий автооновленням
  $apt update >/dev/null
  $apt install -y docker.io docker-compose-v2 ufw fail2ban unattended-upgrades curl ca-certificates >/dev/null
  ok "Пакети встановлено"

  mkdir -p /etc/docker
  if [ ! -f /etc/docker/daemon.json ]; then
    printf '{ "log-driver": "json-file", "log-opts": { "max-size": "20m", "max-file": "5" } }\n' > /etc/docker/daemon.json
  fi
  systemctl enable --now docker >/dev/null 2>&1
  systemctl restart docker
  docker compose version >/dev/null || die "Docker Compose не встановився"
  ok "Docker $(docker version --format '{{.Server.Version}}' 2>/dev/null)"

  ufw allow 22/tcp >/dev/null
  ufw allow 80/tcp >/dev/null
  ufw allow 443/tcp >/dev/null
  ufw allow 443/udp >/dev/null
  ufw --force enable >/dev/null
  ok "Фаєрвол: відкриті лише SSH (22), HTTP (80), HTTPS (443)"

  systemctl enable --now fail2ban >/dev/null 2>&1 || true
  printf 'APT::Periodic::Update-Package-Lists "1";\nAPT::Periodic::Unattended-Upgrade "1";\n' > /etc/apt/apt.conf.d/20auto-upgrades
  ok "Оновлення безпеки ставляться автоматично; fail2ban блокує підбір паролів"

  if [ -s /root/.ssh/authorized_keys ] && [ -d /etc/ssh/sshd_config.d ] && command -v sshd >/dev/null 2>&1; then
    printf 'PasswordAuthentication no\nKbdInteractiveAuthentication no\nPermitRootLogin prohibit-password\n' > /etc/ssh/sshd_config.d/10-zonart.conf
    mkdir -p /run/sshd
    if sshd -t 2>/dev/null; then
      systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
      ok "Вхід на сервер — лише за SSH-ключем (пароль вимкнено)"
    else
      rm -f /etc/ssh/sshd_config.d/10-zonart.conf
      warn "Налаштування SSH не застосовано — вхід за паролем залишився"
    fi
  else
    warn "SSH-ключ не додано — вхід за паролем залишився увімкненим"
  fi

  if swapon --show=NAME --noheadings | grep -q .; then
    ok "Swap уже є"
  elif fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile; then
    grep -q '^/swapfile ' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
    ok "Swap 4 ГБ"
  else
    rm -f /swapfile; warn "Swap не створено — сайт працюватиме й без нього"
  fi
  echo 'vm.swappiness=10' > /etc/sysctl.d/90-zonart.conf
  sysctl -q -p /etc/sysctl.d/90-zonart.conf || true
  timedatectl set-timezone Europe/Chisinau 2>/dev/null || true
  ok "Часовий пояс Europe/Chisinau"
  ok "Сервер готовий"
}

# ---------- де зберігаються дані ----------
data_dir() {
  local d; d="$(env_get DATA_DIR)"
  if [ -z "$d" ]; then
    d="${ZONART_DATA_DIR:-}"
    if [ -z "$d" ]; then # окремий том Hetzner, якщо є; інакше — основний диск
      local m; m="$(find /mnt -maxdepth 1 -name 'HC_Volume_*' -type d 2>/dev/null | head -n 1)"
      if [ -n "$m" ] && mountpoint -q "$m"; then d="$m/zonart"; else d=/srv/zonart; fi
    fi
  fi
  echo "$d"
}

disk_use() { df -P "$1" | awk 'NR==2 {gsub("%","",$5); print $5}'; }
disk_check() { # попередження, коли диск заповнений більш ніж на 80 %
  local u; u="$(disk_use "$1")"
  if [ "$u" -ge 90 ]; then warn "Диск заповнений на ${u}% — терміново звільніть місце або збільште диск"
  elif [ "$u" -ge 80 ]; then warn "Диск заповнений на ${u}% — час подумати про перенесення фото у сховище файлів"
  fi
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
      ok "Сайт запустився"; return 0
    fi
    sleep 2
  done
  compose logs --tail 60 app || true
  die "Сайт не запустився за 3 хвилини — журнал вище"
}

check_https() {
  local domain; domain="$(env_get DOMAIN)"
  step "Перевіряю https://$domain (сертифікат видається автоматично, до 2 хвилин)…"
  local i
  for i in $(seq 1 "${ZONART_HTTPS_TRIES:-24}"); do
    if curl -fsS -m 10 "https://$domain/healthz" >/dev/null 2>&1; then ok "https://$domain працює"; return 0; fi
    sleep 5
  done
  local ip dns
  ip="$(ip -4 -o route get 1.1.1.1 2>/dev/null | awk '{for(i=1;i<NF;i++) if($i=="src") print $(i+1)}' || true)"
  dns="$(getent ahostsv4 "$domain" 2>/dev/null | awk '{print $1; exit}' || true)"
  warn "https://$domain поки що не відкривається."
  if [ -z "$dns" ] || [ "$dns" != "$ip" ]; then
    say "  Домен вказує на «${dns:-нікуди}», а IP сервера — ${ip:-невідомо}."
    say "  У DNS домену (netcup CCP → Domains → DNS) додайте A-записи: @ → ${ip:-IP сервера} і www → ${ip:-IP сервера}."
    say "  Щойно DNS оновиться, сертифікат з'явиться сам — повторювати встановлення не треба."
  else
    say "  DNS правильний. Зачекайте кілька хвилин і відкрийте сайт ще раз; журнал: server.sh logs"
  fi
}

install_cron() {
  cat > /etc/cron.d/zonart <<CRON
# ZONART: резервна копія бази щоночі о 03:30
30 3 * * * root $SELF backup >> /var/log/zonart-backup.log 2>&1
CRON
  chmod 644 /etc/cron.d/zonart
}

up() {
  step "Збираю і запускаю сайт (перший раз — 2–4 хвилини)…"
  compose up -d --build --remove-orphans
  wait_app
  docker image prune -f >/dev/null 2>&1 || true
}

# ---------- команди ----------
cmd_install() {
  local domain="${1:-}" email="${2:-}"
  domain="$(printf '%s' "$domain" | tr 'A-Z' 'a-z' | sed 's#^https\?://##; s#/.*$##; s#^www\.##')"
  printf '%s' "$domain" | grep -Eq '^[a-z0-9-]+(\.[a-z0-9-]+)+$' || die "Вкажіть домен, наприклад zonart-imobiliare.com"
  printf '%s' "$email" | grep -Eq '^[^@ ]+@[^@ ]+\.[^@ ]+$' || die "Вкажіть email адміністратора"
  command -v docker >/dev/null 2>&1 && docker compose version >/dev/null 2>&1 || die "Docker не встановлено: спершу server.sh prepare"

  local dir; dir="$(data_dir)"
  mkdir -p "$dir/postgres" "$dir/backups"
  chmod 700 "$dir/backups"
  step "Налаштування (.env)"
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
    (umask 077; printf 'Сайт: https://%s\nАдміністратор: %s\nПароль: %s\n' "$domain" "$email" "$(env_get ADMIN_PASSWORD)" > /root/zonart-admin.txt)
  fi
  tune_postgres
  ok "Домен $domain, дані в $dir"

  up
  install_cron
  ok "Резервна копія бази — щоночі о 03:30 ($dir/backups)"
  disk_check "$dir"
  check_https

  if [ "$new_admin" = 1 ]; then
    step "Вхід адміністратора (збережено на сервері в /root/zonart-admin.txt)"
    say "  Email:  $(env_get ADMIN_EMAIL)"
    say "  Пароль: $(env_get ADMIN_PASSWORD)"
    say "  Після перенесення бази з Neon вхід буде таким самим, як на старому сайті."
  else
    say "Вхід першого адміністратора записаний на сервері в /root/zonart-admin.txt"
  fi
  ok "Готово: https://$domain"
}

cmd_update() {
  [ -f .env ] || die "Сайт ще не встановлено: server.sh install <домен> <email>"
  tune_postgres
  up
  install_cron
  disk_check "$(env_get DATA_DIR)"
  ok "Сайт оновлено: https://$(env_get DOMAIN)"
}

db_size() { compose exec -T db psql -U zonart -d zonart -tAc "SELECT pg_database_size('zonart')" 2>/dev/null | tr -d '[:space:]'; }
free_bytes() { df -PB1 "$1" | awk 'NR==2 {print $4}'; }

cmd_backup() {
  local dir; dir="$(env_get DATA_DIR)/backups"
  mkdir -p "$dir"
  local size; size="$(db_size)"; [ -n "$size" ] || die "База не відповідає — сайт запущено? (server.sh status)"
  local need=$(( size * 13 / 10 )) keep=7
  # Старі копії видаляються: лишаємо не більше 7 і стільки, щоб нова вмістилася на диску
  while :; do
    local list n; list="$(ls -1t "$dir"/zonart-*.dump 2>/dev/null || true)"
    n=$(printf '%s' "$list" | grep -c . || true)
    if [ "$n" -ge "$keep" ] || { [ "$n" -gt 1 ] && [ "$(free_bytes "$dir")" -lt "$need" ]; }; then
      rm -f "$(printf '%s\n' "$list" | tail -n 1)"; continue
    fi
    break
  done
  [ "$(free_bytes "$dir")" -ge "$need" ] || die "На диску замало місця для копії ($(( need / 1024 / 1024 )) МБ)"
  local f; f="$dir/zonart-$(date +%Y-%m-%d-%H%M%S).dump"
  compose exec -T db pg_dump -U zonart -d zonart -Fc -Z 1 > "$f.tmp"
  mv "$f.tmp" "$f"
  chmod 600 "$f"
  ok "Резервна копія: $f ($(du -h "$f" | cut -f1))"
  disk_check "$dir"
}

counts_sql="SELECT (SELECT count(*) FROM users)||' '||(SELECT count(*) FROM listings)||' '||(SELECT count(*) FROM listing_photos)||' '||(SELECT count(*) FROM audit_logs)"

restore_from() { # $1 — звідки; зупиняє сайт і створює порожню базу
  step "Відновлюю базу ($1)…"
  compose stop app >/dev/null
  compose exec -T db psql -U zonart -d postgres -v ON_ERROR_STOP=1 -q \
    -c "DROP DATABASE IF EXISTS zonart WITH (FORCE)" -c "CREATE DATABASE zonart OWNER zonart" >/dev/null
}

after_restore() {
  compose start app >/dev/null
  wait_app
  local c; c="$(compose exec -T db psql -U zonart -d zonart -tAc "$counts_sql" | tr -d '\r')"
  set -- $c
  ok "Користувачів: $1, об'єктів: $2, фото: $3, записів журналу: $4"
  local broken; broken="$(compose exec -T db psql -U zonart -d zonart -tAc 'SELECT count(*) FROM audit_verify()' 2>/dev/null | tr -d '[:space:]')"
  [ "$broken" = "0" ] && ok "Журнал подій цілий (перевірка ланцюжка)" || warn "Перевірка журналу: $broken проблем"
}

cmd_import_neon() {
  [ -f .env ] || die "Спершу встановіть сайт: server.sh install <домен> <email>"
  local url; IFS= read -r url || true
  url="$(printf '%s' "$url" | tr -d '\r' | sed "s/^psql //; s/^'//; s/'$//")"
  printf '%s' "$url" | grep -Eq '^postgres(ql)?://' || die "Потрібен рядок підключення Neon вигляду postgresql://…"
  url="$(printf '%s' "$url" | sed 's/-pooler\././')" # pg_dump — лише через пряме підключення
  step "Перевіряю підключення до Neon…"
  local src; src="$(printf '%s\n' "$url" | compose exec -T db sh -c 'read -r U; psql "$U" -tAc "$0"' "$counts_sql" 2>&1 | tr -d '\r')" \
    || die "Не вдалося підключитися до Neon: $src"
  set -- $src
  ok "У Neon: користувачів $1, об'єктів $2, фото $3, записів журналу $4"
  if [ "$(compose exec -T db psql -U zonart -d zonart -tAc 'SELECT count(*) FROM listings' 2>/dev/null | tr -d '[:space:]')" != "0" ]; then
    cmd_backup
  fi
  restore_from "з Neon, може тривати кілька хвилин"
  local out
  out="$(printf '%s\n' "$url" | compose exec -T db sh -c 'read -r U; pg_dump "$U" -Fc -Z 0 --no-owner --no-acl | pg_restore -U zonart -d zonart --no-owner --no-acl' 2>&1)" || true
  [ -n "$out" ] && printf '%s\n' "$out" | tail -n 5 | sed 's/^/  /'
  after_restore
}

cmd_restore() {
  local f="${1:-}"
  [ -f "$f" ] || die "Файл не знайдено: $f (копії: $(env_get DATA_DIR)/backups)"
  restore_from "$(basename "$f")"
  compose exec -T db pg_restore -U zonart -d zonart --no-owner --no-acl < "$f" || warn "pg_restore повідомив про попередження"
  after_restore
}

cmd_status() {
  [ -f .env ] || die "Сайт ще не встановлено"
  compose ps
  local dir; dir="$(env_get DATA_DIR)"
  local size; size="$(db_size)"
  say ""
  say "Сайт:     https://$(env_get DOMAIN)"
  say "База:     $(( ${size:-0} / 1024 / 1024 )) МБ"
  say "Диск:     $(df -h "$dir" | awk 'NR==2 {print $3" зайнято з "$2", вільно "$4" ("$5")"}')"
  local last; last="$(ls -1t "$dir"/backups/zonart-*.dump 2>/dev/null | head -n 1 || true)"
  say "Копія:    ${last:-ще немає}"
  say "Пам'ять:  $(free -h | awk '/Mem:/ {print $3" з "$2}')"
  disk_check "$dir"
}

case "${1:-}" in
  prepare) cmd_prepare ;;
  install) shift; cmd_install "$@" ;;
  update) cmd_update ;;
  import-neon) cmd_import_neon ;;
  backup) cmd_backup ;;
  restore) shift; cmd_restore "$@" ;;
  status) cmd_status ;;
  logs) compose logs --tail "${2:-200}" app caddy ;;
  set-env) # KEY=значення рядками зі stdin; лише дозволені ключі (вхід через Google)
    while IFS= read -r line; do
      k="${line%%=*}"; v="${line#*=}"
      case "$k" in GOOGLE_CLIENT_ID|GOOGLE_CLIENT_SECRET) printf '%s' "$v" | grep -q '^[A-Za-z0-9._-]*$' && env_set "$k" "$v" ;; esac
    done ;;
  latest-backup) ls -1t "$(env_get DATA_DIR)"/backups/zonart-*.dump 2>/dev/null | head -n 1 ;;
  *) sed -n '2,13p' "$0"; exit 1 ;;
esac
