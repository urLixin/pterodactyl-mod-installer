#!/usr/bin/env bash
# Local test rig: a stock Pterodactyl panel built from source, plus a real Wings node, both in
# Docker on host networking so the browser, the panel and Wings all meet on 127.0.0.1.
# Everything it creates is named mim-* and lives in $WORK (default ~/mim-work).
#
#   scripts/rig.sh up [version]     MySQL, panel (composer + migrate + seed), Wings node
#   scripts/rig.sh build [version]  build the panel frontend (yarn) after install.sh changed it
#   scripts/rig.sh check [version]  install into a fresh source tree, build, tsc/eslint/jest, PHP lint (no DB)
#   scripts/rig.sh art <args...>    php artisan inside the panel container
#   scripts/rig.sh phpunit          run the add-on's PHP tests (tests/php) inside the panel
#   scripts/rig.sh down             remove every mim-* container (keeps $WORK)
#
# Needs: Docker. Downloads the Pterodactyl source for the version on first use.
# Ports: panel 127.0.0.1:8215, Wings API 8481, Wings SFTP 2281, MySQL 127.0.0.1:33215.
set -euo pipefail

VERSION=${2:-${MIM_PTERO_VERSION:-1.15.2}}
WORK=${WORK:-$HOME/mim-work}
PHP_IMAGE=${PHP_IMAGE:-pterodactyl-php:8.3}   # any PHP 8.3 image with composer and the panel's extensions
NODE_IMAGE=${NODE_IMAGE:-node:22-bookworm}
WINGS_IMAGE=${WINGS_IMAGE:-ghcr.io/pterodactyl/wings:latest}
PANEL=$WORK/panel-$VERSION
PANEL_PORT=8215 WINGS_PORT=8481 SFTP_PORT=2281 DB_PORT=33215
REPO=$(cd "$(dirname "$0")/.." && pwd)

say() { echo "rig: $*"; }

secret() {   # throwaway DB password for this local rig only, kept outside the repo
    mkdir -p "$WORK"
    [ -f "$WORK/db.secret" ] || (umask 077; head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' > "$WORK/db.secret")
    cat "$WORK/db.secret"
}

art() { docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp -w /var/www/pterodactyl mim-panel php artisan "$@"; }

db() {
    if ! docker ps --format '{{.Names}}' | grep -qx mim-mysql; then
        docker rm -f mim-mysql >/dev/null 2>&1 || true
        docker run -d --name mim-mysql -p "127.0.0.1:$DB_PORT:3306" -e MYSQL_ROOT_PASSWORD="$(secret)" \
            -e MYSQL_DATABASE=panel mysql:8.0 >/dev/null
    fi
    for _ in $(seq 90); do
        docker exec mim-mysql mysqladmin ping -h127.0.0.1 -uroot -p"$(secret)" --silent 2>/dev/null && return 0
        sleep 2
    done
    echo "rig: mysql did not come up" >&2; return 1
}

source_tree() {
    [ -d "$PANEL" ] && return 0
    local tgz=$WORK/dl/panel-$VERSION-src.tgz
    mkdir -p "$WORK/dl"
    [ -f "$tgz" ] || docker run --rm --network host -v "$WORK/dl:/dl" "$NODE_IMAGE" \
        curl -fsSL -o "/dl/panel-$VERSION-src.tgz" "https://github.com/pterodactyl/panel/archive/refs/tags/v$VERSION.tar.gz"
    mkdir -p "$PANEL"
    tar xzf "$tgz" -C "$PANEL" --strip-components=1
    # A pristine copy, to prove uninstall restores the panel exactly.
    mkdir -p "$WORK/pristine-$VERSION" && cp -a "$PANEL/." "$WORK/pristine-$VERSION/"
}

panel() {
    source_tree
    local key; key="base64:$(head -c 32 /dev/urandom | base64)"
    [ -f "$PANEL/.env" ] || {
        printf '%s\n' "APP_ENV=production" "APP_DEBUG=false" "APP_KEY=$key" "APP_URL=http://127.0.0.1:$PANEL_PORT" \
            "APP_TIMEZONE=UTC" "APP_ENVIRONMENT_ONLY=false" "LOG_CHANNEL=single" "DB_CONNECTION=mysql" \
            "DB_HOST=127.0.0.1" "DB_PORT=$DB_PORT" "DB_DATABASE=panel" "DB_USERNAME=root" "DB_PASSWORD=$(secret)" \
            "CACHE_DRIVER=file" "SESSION_DRIVER=file" "QUEUE_CONNECTION=sync" "MAIL_MAILER=array" \
            "RECAPTCHA_ENABLED=false" "HASHIDS_SALT=mimrig$RANDOM" "HASHIDS_LENGTH=8" > "$PANEL/.env"
        chmod 600 "$PANEL/.env"
    }
    # Optional CurseForge key for the Modpacks tab: one line in $WORK/curseforge.key.
    if [ -f "$WORK/curseforge.key" ] && ! grep -q '^CURSEFORGE_API_KEY=' "$PANEL/.env"; then
        printf 'CURSEFORGE_API_KEY=%s\n' "$(tr -d '[:space:]' < "$WORK/curseforge.key")" >> "$PANEL/.env"
    fi
    docker rm -f mim-panel >/dev/null 2>&1 || true
    docker run -d --name mim-panel --network host -u "$(id -u):$(id -g)" -e HOME=/tmp -e COMPOSER_HOME=/tmp/composer \
        -e PHP_CLI_SERVER_WORKERS=6 -v "$PANEL:/var/www/pterodactyl" -v "$REPO:/opt/mod-installer:ro" \
        -w /var/www/pterodactyl --entrypoint sleep "$PHP_IMAGE" infinity >/dev/null
    docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp -e COMPOSER_HOME=/tmp/composer -w /var/www/pterodactyl mim-panel \
        composer install --no-interaction --no-progress --quiet --no-dev --optimize-autoloader
    # The PHP image has no mysql client, so Laravel cannot load the schema dump itself.
    if ! docker exec mim-mysql mysql -uroot -p"$(secret)" panel -e 'select 1 from migrations limit 1' >/dev/null 2>&1; then
        docker exec -i mim-mysql mysql -uroot -p"$(secret)" panel < "$PANEL/database/schema/mysql-schema.sql" 2>/dev/null
    fi
    art migrate --force --seed >/dev/null
    serve
    say "panel $VERSION on http://127.0.0.1:$PANEL_PORT ($PANEL)"
}

serve() {
    docker exec -d -u "$(id -u):$(id -g)" -e HOME=/tmp -e PHP_CLI_SERVER_WORKERS=6 -w /var/www/pterodactyl mim-panel \
        php artisan serve --host 127.0.0.1 --port "$PANEL_PORT"
}

build() {
    source_tree
    mkdir -p "$WORK/yarn-cache"   # before Docker mounts it, or Docker creates it as root
    docker run --rm --network host -u "$(id -u):$(id -g)" -e HOME=/tmp -e YARN_CACHE_FOLDER=/tmp/yarn \
        -v "$PANEL:/app" -v "$WORK/yarn-cache:/tmp/yarn" -w /app "$NODE_IMAGE" \
        sh -c 'yarn install --frozen-lockfile --silent --network-timeout 600000 && yarn run build:production' \
        > "$WORK/build-$VERSION.log" 2>&1 || { tail -30 "$WORK/build-$VERSION.log" >&2; return 1; }
    say "frontend built (log: $WORK/build-$VERSION.log)"
}

wings() {
    local w=$WORK/wings
    mkdir -p "$w"/{lib/volumes,lib/archives,lib/backups,log,tmp,run/etc,run/machine-id}
    # One location, one node on 127.0.0.1, a few allocations. Idempotent.
    art tinker --execute='
        $l = \Pterodactyl\Models\Location::firstOrCreate(["short" => "local"], ["long" => "Local rig"]);
        $n = \Pterodactyl\Models\Node::where("name", "mim-node")->first();
        if (!$n) {
            $n = app(\Pterodactyl\Services\Nodes\NodeCreationService::class)->handle([
                "name" => "mim-node", "location_id" => $l->id, "fqdn" => "127.0.0.1", "scheme" => "http",
                "behind_proxy" => false, "public" => true, "memory" => 16384, "memory_overallocate" => 0,
                "disk" => 50000, "disk_overallocate" => 0, "upload_size" => 100,
                "daemonListen" => '"$WINGS_PORT"', "daemonSFTP" => '"$SFTP_PORT"', "daemonBase" => "'"$w"'/lib/volumes",
            ]);
        }
        foreach (range(25601, 25610) as $p) {
            \Pterodactyl\Models\Allocation::firstOrCreate(["node_id" => $n->id, "ip" => "127.0.0.1", "port" => $p]);
        }' >/dev/null
    # Node identity from the panel; paths, ports and uid are ours (one file, no duplicate keys).
    local id
    id=$(art tinker --execute='$n = \Pterodactyl\Models\Node::where("name","mim-node")->first();
        echo $n->uuid, " ", $n->daemon_token_id, " ", $n->getDecryptedKey();')
    read -r uuid token_id token <<<"$id"
    (umask 077; cat > "$w/config.yml" <<YML
debug: false
uuid: $uuid
token_id: $token_id
token: $token
api:
  host: 0.0.0.0
  port: $WINGS_PORT
  ssl: {enabled: false}
  upload_limit: 100
remote: http://127.0.0.1:$PANEL_PORT
system:
  root_directory: $w/lib
  log_directory: $w/log
  data: $w/lib/volumes
  archive_directory: $w/lib/archives
  backup_directory: $w/lib/backups
  tmp_directory: $w/tmp
  username: pterodactyl
  user: {uid: $(id -u), gid: $(id -g)}
  passwd: {enabled: false, directory: $w/run/etc}
  machine_id: {enabled: false, directory: $w/run/machine-id}
  sftp: {bind_port: $SFTP_PORT}
allowed_origins: ["http://127.0.0.1:$PANEL_PORT"]
YML
    )
    docker rm -f mim-wings >/dev/null 2>&1 || true
    docker run -d --name mim-wings --network host -e TZ=UTC -e WINGS_UID="$(id -u)" -e WINGS_GID="$(id -g)" \
        -v /var/run/docker.sock:/var/run/docker.sock -v /var/lib/docker/containers:/var/lib/docker/containers \
        -v "$w:$w" -v "$w/config.yml:/etc/pterodactyl/config.yml" "$WINGS_IMAGE" >/dev/null
    for _ in $(seq 30); do
        [ "$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$WINGS_PORT/api/system")" = 401 ] && break
        sleep 1
    done
    say "wings on 127.0.0.1:$WINGS_PORT ($w)"
}

phpunit() {
    # Dev dependencies, a separate test database, then the add-on's own PHP tests.
    docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp -e COMPOSER_HOME=/tmp/composer -w /var/www/pterodactyl mim-panel \
        composer install --no-interaction --no-progress --quiet
    docker exec mim-mysql mysql -uroot -p"$(secret)" -e 'CREATE DATABASE IF NOT EXISTS panel_test' 2>/dev/null
    if ! docker exec mim-mysql mysql -uroot -p"$(secret)" panel_test -e 'select 1 from migrations limit 1' >/dev/null 2>&1; then
        docker exec -i mim-mysql mysql -uroot -p"$(secret)" panel_test < "$PANEL/database/schema/mysql-schema.sql" 2>/dev/null
    fi
    sed -e 's/^APP_ENV=.*/APP_ENV=testing/' -e 's/^DB_DATABASE=.*/DB_DATABASE=panel_test/' -e '/^CURSEFORGE_API_KEY=/d' \
        "$PANEL/.env" > "$PANEL/.env.testing"
    chmod 600 "$PANEL/.env.testing"
    art migrate --force --seed --env=testing >/dev/null
    local dest=$PANEL/tests/Integration/Api/Client/Server/ModInstaller
    mkdir -p "$dest" && cp "$REPO"/tests/php/*.php "$dest/"
    docker exec -u "$(id -u):$(id -g)" -e HOME=/tmp -e SKIP_MIGRATIONS=1 -w /var/www/pterodactyl mim-panel \
        php vendor/bin/phpunit --testdox tests/Integration/Api/Client/Server/ModInstaller
}

down() {
    docker ps -a --format '{{.Names}}' | grep '^mim-' | xargs -r docker rm -f >/dev/null
    say "removed mim-* containers (data kept in $WORK)"
}

check() {   # compile check for another panel version: no database, no Wings
    source_tree
    [ -d "$PANEL/.mod-installer" ] || bash "$REPO/install.sh" --panel "$PANEL" --no-build
    build
    docker run --rm -u "$(id -u):$(id -g)" -e HOME=/tmp -v "$PANEL:/app" -w /app "$NODE_IMAGE" sh -c \
        'npx tsc --noEmit && npx eslint resources/scripts/*/mod-installer resources/scripts/*/*/mod-installer \
         && npx jest resources/scripts/lib/mod-installer'
    docker run --rm -v "$PANEL:/app" -w /app --entrypoint sh "${CHECK_PHP_IMAGE:-php:8.3-cli}" -c \
        'for f in routes/api-client.php $(grep "\.php$" .mod-installer/files.txt); do php -l "$f" >/dev/null || exit 1; done'
    say "check $VERSION: installed, built, tsc + eslint + jest pass, PHP lints"
}

case "${1:-}" in
    up) db; panel; wings ;;   # not `a && b`: that turns off set -e inside the functions
    build) build ;;
    check) check ;;
    serve) serve ;;
    wings) wings ;;
    art) shift; art "$@" ;;
    phpunit) phpunit ;;
    down) down ;;
    *) sed -n '2,13p' "$0" | sed 's/^# \{0,1\}//'; exit 1 ;;
esac
