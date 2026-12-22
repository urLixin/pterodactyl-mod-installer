#!/usr/bin/env bash
# install.sh against a fake panel tree: no PHP, database or network needed.
#   tests/install.sh
set -euo pipefail

REPO=$(cd "$(dirname "$0")/.." && pwd)
WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
PANEL=$WORK/panel
API=routes/api-client.php
ROUTES=resources/scripts/routers/routes.ts

fail() { echo "FAIL: $*" >&2; exit 1; }
run() { bash "$REPO/install.sh" --panel "$PANEL" --no-build "$@" >"$WORK/log" 2>&1; }

fresh() {
    rm -rf "$PANEL" "$WORK/stock"
    mkdir -p "$PANEL/routes" "$PANEL/$(dirname "$ROUTES")"
    touch "$PANEL/artisan"
    printf '%s\n' '<?php' '// version 1' "    Route::group(['prefix' => '/files'], function () {" '    });' > "$PANEL/$API"
    printf '%s\n' "import A from 'a';" 'export default {' '    server: [' '        {' "            path: '/databases'," \
        "            name: 'Databases'," '        },' '    ],' '};' > "$PANEL/$ROUTES"
    cp -a "$PANEL" "$WORK/stock"
}

# Install, then uninstall: the tree is exactly what it was.
fresh
run || fail "install: $(cat "$WORK/log")"
[ "$(grep -c '// mod-installer' "$PANEL/$ROUTES")" = 4 ] || fail "routes.ts not patched"
grep -q '// mod-installer' "$PANEL/$API" || fail "api-client.php not patched"
run --uninstall || fail "uninstall: $(cat "$WORK/log")"
diff -r "$WORK/stock" "$PANEL" || fail "uninstall left differences"
echo "ok   uninstall restores a stock panel exactly"

# Another add-on edited routes.ts after the install: its line stays.
fresh; run
sed -i "s|^import A.*|&\nimport Other from 'other';|" "$PANEL/$ROUTES"
run --uninstall || fail "uninstall: $(cat "$WORK/log")"
sed "s|^import A.*|&\nimport Other from 'other';|" "$WORK/stock/$ROUTES" | diff - "$PANEL/$ROUTES" || fail "later edit lost"
echo "ok   uninstall keeps later edits"

# A panel update replaced both files with new stock ones: uninstall must not bring the old ones back.
fresh; run
sed 's/version 1/version 2/' "$WORK/stock/$API" > "$PANEL/$API"
cp "$WORK/stock/$ROUTES" "$PANEL/$ROUTES"
run --uninstall || fail "uninstall: $(cat "$WORK/log")"
grep -q 'version 2' "$PANEL/$API" || fail "the updated api-client.php was reverted"
run || fail "reinstall after an update: $(cat "$WORK/log")"
echo "ok   uninstall and reinstall after a panel update"

# The require line lost its marker: removing the route file would break the client API.
fresh; run
sed -i 's| // mod-installer$||' "$PANEL/$API"
run --uninstall && fail "uninstall went on with the routes still required"
[ -f "$PANEL/routes/mod-installer.php" ] || fail "files were removed anyway"
echo "ok   uninstall stops while the routes are still in use"
