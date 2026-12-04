# Plan: Pterodactyl Mod & Plugin Installer

An open-source add-on for stock Pterodactyl that adds two server pages:

- **Plugins**: browse Modrinth plugins (Paper, Purpur, Spigot, Bukkit, Folia, Velocity,
  Waterfall, BungeeCord) and install them into `/plugins`.
- **Mods**: browse Modrinth mods that run on a server (Fabric, Forge, NeoForge, Quilt) and
  install them into `/mods`. Plus a **Modpacks** tab: browse CurseForge modpacks and install
  one onto the server.

It is extracted from a production panel, where the Modrinth part has run since
2026-09-05. The CurseForge modpack installer is new.

## What it must do

1. Read the server's loader and Minecraft version from its files, not the egg (eggs lie:
   `MINECRAFT_VERSION=latest`, a Paper egg running Fabric). Startup command, then root jar
   names, then `version_history.json`, then `logs/latest.log`. Show where each fact came from.
2. Search Modrinth with the right loader and version filters. Mods: hide client-only mods
   (`server_side` must be `required` or `optional`).
3. Install the best matching file: exact Minecraft version, else same release family, else
   newest, and say so when it is not exact. Install required dependencies too.
4. List what is installed, with enable, disable (rename to `.disabled`), delete, and a check
   for updates.
5. Modpacks (CurseForge): search, pick a version, install:
   - the pack's **server pack** when the author publishes one (pull zip, extract, flatten a
     single top-level folder);
   - otherwise build the server from the pack manifest: every mod file CurseForge allows
     third parties to download, plus the `overrides/` folder. Mods whose authors block
     third-party downloads are listed, not silently skipped;
   - then put the right loader in place as the server jar: Fabric server launcher, or
     NeoForged ServerStarterJar (LGPL-2.1, bundled) for Forge and NeoForge.
   The server must be stopped first; the dialog says what gets overwritten and recommends a
   backup.
6. Never expose the CurseForge API key to the browser: a small panel controller proxies the
   few CurseForge calls. Without a key the Modpacks tab says how to add one.
7. Only users with file permissions on the server see the pages (`file.*`).

## How it installs

A standalone `install.sh` (Blueprint is not required, and many themes do not support it):
copies the add-on files into the panel, patches the route group in `routes/api-client.php`
and the server route list in `resources/scripts/routers/routes.ts`, adds the config file,
rebuilds the frontend. `install.sh --uninstall` reverses every change. Backups of every
patched file are kept.

All file work goes through Wings with the stock client API (`files/pull`, `files/decompress`,
`files/rename`, `files/delete`, `files/upload`), so it needs no Wings changes.

## Not in scope (v1)

- Hytale and Rust/uMod.
- Modrinth modpacks (`.mrpack`), Hangar, SpigotMC. Candidates for later.

## Test plan (all must pass before the repo is published)

1. Unit: Jest for detection, version picking, CurseForge manifest handling; PHPUnit for the
   proxy controller (fake HTTP), including "no key" and "key never in response".
2. Rig: stock Pterodactyl **1.15.2** panel + a real Wings node, both local and separate from
   any existing dev stack. Frontend built from the stock source with the add-on installed by
   `install.sh`.
3. End to end in a browser on the stock theme:
   - Paper server: search, install a plugin with a dependency, disable, enable, delete.
   - Fabric server: install a mod plus its required dependency; client-only mods absent.
   - CurseForge modpack with a server pack: installs, server starts to "Done".
   - CurseForge modpack without a server pack: built from the manifest, blocked mods listed.
   - A user without file permission does not see the pages.
4. `install.sh --uninstall` leaves the panel byte-identical to stock (checksums).
5. Build check on Pterodactyl **1.12.4**.

## Then

- Screenshots of every page from the test run, README, GitHub description and topics,
  MIT licence, publish `urLixin/pterodactyl-mod-installer`.
- Every change is its own commit.
