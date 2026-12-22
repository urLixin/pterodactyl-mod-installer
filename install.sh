#!/usr/bin/env bash
# Pterodactyl Mod & Plugin Installer: install or remove the add-on on a Pterodactyl panel.
#
#   ./install.sh [--panel DIR] [--no-build]       install (default panel: /var/www/pterodactyl)
#   ./install.sh [--panel DIR] --uninstall        remove it and restore the patched files exactly
#
# What it changes in the panel:
#   - adds the files under src/ (listed in DIR/.mod-installer/files.txt)
#   - routes/api-client.php: one `require` line for routes/mod-installer.php
#   - resources/scripts/routers/routes.ts: two imports and the Plugins and Mods pages
#   - rebuilds the frontend (yarn build:production) and clears Laravel's caches
# Originals of the two patched files are kept in DIR/.mod-installer/backup.
set -euo pipefail

PANEL=/var/www/pterodactyl
BUILD=1
ACTION=install
while [ $# -gt 0 ]; do
    case "$1" in
        --panel) PANEL=${2:?--panel needs a directory}; shift 2 ;;
        --no-build) BUILD=0; shift ;;
        --uninstall) ACTION=uninstall; shift ;;
        -h|--help) sed -n '2,12p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
        *) echo "install.sh: unknown option '$1' (see --help)" >&2; exit 2 ;;
    esac
done

SRC=$(cd "$(dirname "$0")" && pwd)/src
STATE=$PANEL/.mod-installer
API=routes/api-client.php
ROUTES=resources/scripts/routers/routes.ts
MARK='// mod-installer'

die() { echo "install.sh: $*" >&2; exit 1; }
say() { echo "install.sh: $*"; }

[ -f "$PANEL/artisan" ] && [ -f "$PANEL/$API" ] && [ -f "$PANEL/$ROUTES" ] \
    || die "$PANEL does not look like a Pterodactyl panel (need artisan, $API and $ROUTES); use --panel DIR"

# Files we add must not belong to anyone else.
added_files() { (cd "$SRC" && find . -type f | sed 's|^\./||' | sort); }

finish() {
    if [ "$BUILD" = 1 ]; then
        say "building the frontend (yarn build:production), this takes a few minutes"
        (cd "$PANEL" && yarn build:production >/dev/null) || die "frontend build failed: run 'yarn build:production' in $PANEL to see why"
    else
        say "skipped the frontend build (--no-build): run 'yarn build:production' in $PANEL"
    fi
    (cd "$PANEL" && php artisan optimize:clear >/dev/null 2>&1) || true
}

install() {
    [ -d "$STATE" ] && die "already installed (found $STATE); run --uninstall first to reinstall (also after a panel update)"
    command -v yarn >/dev/null 2>&1 || [ "$BUILD" = 0 ] || die "yarn not found; install Node.js and yarn, or pass --no-build"

    local f
    while read -r f; do
        [ -e "$PANEL/$f" ] && die "$f already exists in the panel; refusing to overwrite it"
    done < <(added_files)
    grep -q "$MARK" "$PANEL/$API" "$PANEL/$ROUTES" && die "the panel already has $MARK lines; restore those files first"

    # The anchors this patch hooks onto. Heavily modified themes may move them.
    grep -q "^    Route::group(\['prefix' => '/files'\]" "$PANEL/$API" \
        || die "could not find the /files route group in $API (modified panel?); see README 'Manual install'"
    grep -q "^            path: '/databases',$" "$PANEL/$ROUTES" \
        || die "could not find the /databases page in $ROUTES (modified theme?); see README 'Manual install'"

    mkdir -p "$STATE/backup/routes" "$STATE/backup/$(dirname "$ROUTES")"
    cp -p "$PANEL/$API" "$STATE/backup/$API"
    cp -p "$PANEL/$ROUTES" "$STATE/backup/$ROUTES"
    added_files > "$STATE/files.txt"

    while read -r f; do
        mkdir -p "$PANEL/$(dirname "$f")"
        cp "$SRC/$f" "$PANEL/$f"
    done < "$STATE/files.txt"

    # routes/api-client.php: our routes inside the /servers/{server} group, before /files.
    awk -v mark="$MARK" '
        !done && /^    Route::group\(\[.prefix. => .\/files.\]/ {
            print "    require __DIR__ . \x27/mod-installer.php\x27; " mark
            done = 1
        }
        { print }
    ' "$STATE/backup/$API" > "$PANEL/$API"

    # routes.ts: imports after the last import, pages before the Databases page.
    awk -v mark="$MARK" '
        { lines[NR] = $0 }
        /^import / { last = NR }
        END {
            for (i = 1; i <= NR; i++) {
                if (lines[i] == "        {" && lines[i + 1] == "            path: \x27/databases\x27,") {
                    print "        {"
                    print "            path: \x27/plugins\x27, " mark
                    print "            permission: \x27file.*\x27,"
                    print "            name: \x27Plugins\x27,"
                    print "            component: ModInstallerPlugins,"
                    print "        },"
                    print "        {"
                    print "            path: \x27/mods\x27, " mark
                    print "            permission: \x27file.*\x27,"
                    print "            name: \x27Mods\x27,"
                    print "            component: ModInstallerMods,"
                    print "        },"
                }
                print lines[i]
                if (i == last) {
                    print "import ModInstallerPlugins from \x27@/components/server/mod-installer/PluginsPage\x27; " mark
                    print "import ModInstallerMods from \x27@/components/server/mod-installer/ModsPage\x27; " mark
                }
            }
        }
    ' "$STATE/backup/$ROUTES" > "$PANEL/$ROUTES"

    # New files take the owner of the panel directory (usually www-data or the panel user).
    local owner; owner=$(stat -c '%u:%g' "$PANEL")
    if [ "$(id -u)" = 0 ]; then
        while read -r f; do chown "$owner" "$PANEL/$f"; done < "$STATE/files.txt"
    fi

    finish
    say "installed. Plugins and Mods are in each server's menu."
    grep -q '^CURSEFORGE_API_KEY=.' "$PANEL/.env" 2>/dev/null \
        || say "optional: add CURSEFORGE_API_KEY=<key> to $PANEL/.env for the Modpacks tab (README: 'CurseForge API key')"
}

# Prints the panel's copy of $1 without our lines. Working on the current file, not the backup,
# keeps what a panel update or another add-on changed in it since the install.
unpatched() {
    awk -v mark="$MARK" '
        { lines[NR] = $0 }
        END {
            for (i = 1; i <= NR; i++) {
                # A page is six lines: "{", the marked path, permission, name, component, "},".
                if (lines[i] == "        {" && index(lines[i + 1], "path:") && index(lines[i + 1], mark) \
                    && index(lines[i + 4], "component: ModInstaller") && lines[i + 5] == "        },") { i += 5; continue }
                if (!index(lines[i], mark)) print lines[i]
            }
        }
    ' "$PANEL/$1"
}

# Puts $1 back using the text in $2; the backup itself when nothing else changed, so it is byte for byte.
restore() {
    if [ "$(cat "$2")" = "$(cat "$STATE/backup/$1")" ]; then
        cp -p "$STATE/backup/$1" "$PANEL/$1"
    else
        cat "$2" > "$PANEL/$1"   # keeps the file's owner and mode
        say "$1 changed since the install: removed only the add-on's lines"
    fi
}

uninstall() {
    [ -d "$STATE" ] || die "not installed (no $STATE)"
    local f tmp
    tmp=$(mktemp -d)
    unpatched "$API" > "$tmp/api"
    unpatched "$ROUTES" > "$tmp/routes"
    if grep -qE 'mod-installer|ModInstaller' "$tmp/api" "$tmp/routes"; then
        rm -rf "$tmp"
        die "$API or $ROUTES still uses the add-on outside the '$MARK' lines; remove that by hand first. Nothing was removed"
    fi
    restore "$API" "$tmp/api"
    restore "$ROUTES" "$tmp/routes"
    rm -rf "$tmp"
    while read -r f; do
        rm -f "$PANEL/$f"
        # Remove the folders we created, only when empty.
        local d; d=$(dirname "$f")
        while [ "$d" != . ] && rmdir "$PANEL/$d" 2>/dev/null; do d=$(dirname "$d"); done
    done < "$STATE/files.txt"
    rm -rf "$STATE"
    finish
    say "removed; $API and $ROUTES no longer load the add-on."
}

"$ACTION"
