<h1 align="center">Pterodactyl Mod Installer</h1>

<p align="center">
  <b>Plugins, mods and modpacks for Minecraft servers, installed from the Pterodactyl client area.</b><br>
  Search Modrinth and CurseForge, click install, and Wings downloads the files straight onto the server.
</p>

<p align="center">
  <img alt="License: MIT" src="https://img.shields.io/badge/license-MIT-blue.svg">
  <img alt="CI" src="https://img.shields.io/badge/CI-jest%20%2B%20phpunit-brightgreen">
  <img alt="Pterodactyl 1.12+" src="https://img.shields.io/badge/Pterodactyl-1.12%2B-0e4688">
  <img alt="Modrinth and CurseForge" src="https://img.shields.io/badge/sources-Modrinth%20%7C%20CurseForge-62b47a">
  <img alt="Stock theme" src="https://img.shields.io/badge/theme-stock-lightgrey">
</p>

<p align="center">
  <img src="docs/screenshots/plugins-browse.png" alt="Plugin browser in the Pterodactyl client area" width="860">
</p>

## What it does

- **Plugins**: browse [Modrinth](https://modrinth.com) and install Paper, Purpur, Spigot, Bukkit, Folia, Velocity, Waterfall and BungeeCord plugins, with their required dependencies.
- **Mods**: Fabric, Forge, NeoForge and Quilt mods from Modrinth. Client-only mods are hidden.
- **Modpacks**: install a [CurseForge](https://www.curseforge.com/minecraft/search?class=modpacks) modpack: the author's server pack when there is one, otherwise every mod from the pack's manifest, plus the right loader.
- **Installed tab**: update check by file hash, disable/enable (`.jar.disabled`), delete.
- Detects the server software and Minecraft version (startup command, jar names, `logs/latest.log`), so searches only show what runs on it.

Works on the stock theme of Pterodactyl **1.12 and later** (tested on 1.15.2 and 1.12.4). Files are downloaded by Wings straight onto the server; nothing passes through the browser except the small Fabric launcher.

| Plugins | Plugin install with its dependency |
| --- | --- |
| ![Plugins](docs/screenshots/plugins-browse.png) | ![Install dialog](docs/screenshots/plugin-install.png) |
| **Mods (Fabric detected)** | **Installed plugins and update check** |
| ![Mods](docs/screenshots/mods-browse.png) | ![Installed](docs/screenshots/plugins-installed.png) |
| **Modpacks from CurseForge** | **A pack with a server pack** |
| ![Modpacks](docs/screenshots/modpacks-browse.png) | ![Server pack](docs/screenshots/modpack-server-pack.png) |
| **A pack without one: Java check and blocked mods** | |
| ![Manifest pack](docs/screenshots/modpack-manifest.png) | |

## Install

You need shell access to the panel host and what building the panel from source needs: Node.js and yarn.

```bash
git clone https://github.com/urLixin/pterodactyl-mod-installer.git
cd pterodactyl-mod-installer
sudo bash install.sh            # panel in /var/www/pterodactyl
sudo bash install.sh --panel /srv/pterodactyl   # somewhere else
```

The installer:

1. Refuses to run if a file it would add already exists, or if the two files it patches do not look stock.
2. Backs up `routes/api-client.php` and `resources/scripts/routers/routes.ts` to `.mod-installer/backup/` in the panel folder.
3. Adds the files under `src/` (listed in `.mod-installer/files.txt`) and adds one line to each patched file.
4. Runs `yarn build:production` and `php artisan optimize:clear`. Use `--no-build` to build yourself.

**Plugins** and **Mods** then appear in every Minecraft server's menu for users with a file permission. Installing needs `file.create`, the same permission as uploading a file.

## CurseForge API key (Modpacks tab)

Plugins and mods come from Modrinth, which needs no key. The Modpacks tab uses the CurseForge API, which needs a free key per panel. Until one is set, the tab shows these steps.

1. Sign in at [console.curseforge.com](https://console.curseforge.com) (any CurseForge or Overwolf account).
2. Create an organization if it asks for one, open **API keys** and copy your key. It starts with `$2a$10$`.
3. On the panel host, add it to the panel's `.env`. Use **single quotes**: inside double quotes the shell expands the `$` in the key.

   ```bash
   echo 'CURSEFORGE_API_KEY=$2a$10$your-key-here' >> /var/www/pterodactyl/.env
   cd /var/www/pterodactyl && php artisan config:clear
   ```

4. Reload the Mods page and switch to **Modpacks · CurseForge**.

The key stays on the panel: the browser talks to the panel, and the panel talks to CurseForge. Search results are cached for 5 minutes and install plans for an hour. Never commit the key or paste it in an issue; if it leaks, delete it in the CurseForge console and create a new one.

## How modpacks are installed

1. **Stop the server.** Install is disabled while it runs.
2. Pick the pack version. The dialog shows the loader and Minecraft version, and warns when the server's Docker image has the wrong Java for it (change it on the **Startup** page).
3. With **Remove the current mods, config and libraries first** checked (the default), `mods`, `config`, `defaultconfigs`, `kubejs`, `scripts` and `libraries` are deleted first. Worlds are kept. Take a backup if you want to go back.
4. With a **server pack**, Wings downloads and extracts it. Without one, the installer downloads the pack, copies its `overrides/` (configs, scripts), then downloads every mod. **Blocked mods** (authors who do not allow downloads by other apps) and client-only mods are listed at the end. Upload blocked mods to `/mods` by hand, and any mod the list says is no longer on CurseForge.
5. The loader goes in as the egg's server jar (`SERVER_JARFILE`):
   - **Fabric**: the official server launcher.
   - **Forge / NeoForge**: the official installer plus [ServerStarterJar](https://github.com/neoforged/ServerStarterJar), which runs the installer on the first start and then boots the server. The first start takes a minute or two longer.
   - **Quilt**: not installed automatically. The dialog says so.

Start the server from the console when it says done.

## Uninstall

```bash
sudo bash install.sh --uninstall   # add --panel DIR if it is not /var/www/pterodactyl
```

This restores the two patched files from the backup, removes every added file and empty folder, rebuilds the frontend and clears the caches. Tested: after uninstall, all 1493 files of a stock 1.15.2 tree are byte-identical to the original.

Changes made to those two files since the install, by a panel update or another add-on, are kept. After a panel update, which replaces both files, run `--uninstall` and install again.

## Manual install (themed or modified panels)

If `install.sh` says your routes do not look stock, install by hand:

1. Copy everything under `src/` into the panel folder, keeping the paths.
2. In `routes/api-client.php`, inside the `/servers/{server}` group, add:

   ```php
   require __DIR__ . '/mod-installer.php';
   ```

3. In `resources/scripts/routers/routes.ts`, import the pages and add two entries to the `server` routes:

   ```ts
   import ModInstallerPlugins from '@/components/server/mod-installer/PluginsPage';
   import ModInstallerMods from '@/components/server/mod-installer/ModsPage';

   { path: '/plugins', permission: 'file.*', name: 'Plugins', component: ModInstallerPlugins },
   { path: '/mods', permission: 'file.*', name: 'Mods', component: ModInstallerMods },
   ```

4. `yarn build:production`, then `php artisan optimize:clear`.

The pages use the panel's own `ServerContentBlock`, `Button`, `Dialog` and Tailwind colours (`gray`, `blue`). On themes that keep those, they match the theme.

## Limits and how they are handled

- **Stock Pterodactyl allows 5 downloads per 10 minutes per server** (`files/pull`). A modpack needs one per mod, so the add-on has its own endpoint, `POST /api/client/servers/{server}/mod-installer/pull`. It needs `file.create`, logs `server:file.pull` like the stock one, allows 120 requests a minute, and only downloads over HTTPS from `cdn.modrinth.com`, `mediafilez.forgecdn.net`, `edge.forgecdn.net`, `maven.minecraftforge.net` and `maven.neoforged.net`. It is not a general download proxy.
- **Wings runs at most 3 downloads per server.** The installer waits and retries.
- **Wings refuses redirects.** CurseForge's `edge.forgecdn.net` answers with a redirect, so the panel hands Wings the `mediafilez.forgecdn.net` URL directly.
- **A download Wings refuses never shows up as a file.** The installer stops with an error after 2 minutes without progress.
- **Two versions of one mod crash Fabric.** A dependency that is already installed in another version is left alone. Installed jars are matched on the name without its version.

## Development

`scripts/rig.sh` runs a stock panel and a real Wings node in Docker, on 127.0.0.1:

```bash
scripts/rig.sh up               # MySQL, panel 1.15.2 (composer, migrate, seed), Wings
bash install.sh --panel ~/mim-work/panel-1.15.2 --no-build && scripts/rig.sh build
scripts/rig.sh phpunit          # tests/php against a separate test database
scripts/rig.sh check 1.12.4     # fresh tree: install, build, tsc, eslint, jest, PHP lint
scripts/rig.sh down
```

`up` and `phpunit` need a PHP 8.3 image with composer and the panel's extensions (`PHP_IMAGE=...`). To test the Modpacks tab, put your own key in `~/mim-work/curseforge.key`; the rig writes it to the rig panel's `.env` only. CI runs the `check` and the PHP tests against 1.15.2 and 1.12.4.

## License

MIT, see [LICENSE](LICENSE). `src/public/mod-installer/server-starter-0.1.35.jar` is NeoForged's [ServerStarterJar](https://github.com/neoforged/ServerStarterJar) 0.1.35, unmodified, under the [LGPL-2.1](licenses/ServerStarterJar-LGPL-2.1.txt).

Not affiliated with Pterodactyl, Modrinth or CurseForge.
