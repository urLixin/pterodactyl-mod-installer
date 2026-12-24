# Changelog

## Unreleased

- Uninstall removes only the add-on's lines from `routes/api-client.php` and `routes.ts`. Before, it put back the copies from install time, which undid panel updates and other add-ons' changes.
- Update check: Quilt servers also find updates for Fabric mods, and Waterfall servers for BungeeCord plugins.
- Modpacks: a required mod whose file was deleted from CurseForge is listed with the mods to upload by hand. Before, it was left out without a warning.

## 1.0.0 - 2026-12-05

First public release.

- Plugins page: Modrinth search for Paper, Purpur, Spigot, Bukkit, Folia, Velocity, Waterfall and BungeeCord, with required dependencies.
- Mods page: Modrinth search for Fabric, Forge, NeoForge and Quilt, server-side mods only.
- Modpacks tab: CurseForge modpacks through a panel-side proxy (API key never reaches the browser). Server packs are extracted as published; packs without one are built from the manifest, with blocked and client-only mods listed. Fabric, Forge and NeoForge loaders are installed automatically.
- Installed tab: update check by file hash, disable/enable, delete.
- Server software and Minecraft version detection.
- Own download endpoint for the mod CDNs, because the stock one allows 5 downloads per 10 minutes per server.
- `install.sh` with backups and `--uninstall`.
- Tested on stock Pterodactyl 1.15.2 (end to end with a real Wings node) and 1.12.4 (build and PHP tests).
