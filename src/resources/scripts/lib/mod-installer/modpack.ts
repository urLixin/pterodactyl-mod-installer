import type { InstallPlan, LoaderType } from '@/api/server/mod-installer/curseforge';

/**
 * Installs a CurseForge modpack onto a server through the stock Wings file endpoints.
 * File operations are passed in, so the whole flow is testable without a server.
 */
export interface Entry {
    name: string;
    size: number;
    isFile: boolean;
}

export interface FileOps {
    list(dir: string): Promise<Entry[]>;
    /** Queue a Wings download; it lands later (see waitForFiles). */
    pull(url: string, dir: string, filename: string): Promise<void>;
    decompress(dir: string, file: string): Promise<void>;
    rename(root: string, moves: { from: string; to: string }[]): Promise<void>;
    remove(dir: string, names: string[]): Promise<void>;
    mkdir(root: string, name: string): Promise<void>;
    /** Put the loader in place as the server jar (Fabric launcher, or starter + installer). */
    installLoader(loader: { type: LoaderType; version: string }, minecraft: string, jarFile: string): Promise<void>;
    sleep(ms: number): Promise<void>;
}

export interface Options {
    /** Delete mods/, config/ and similar before installing, so nothing from an old pack stays. */
    wipe: boolean;
    jarFile: string;
    log: (line: string) => void;
}

export const TEMP_DIR = '.mim-pack';
export const SERVER_PACK_ZIP = '.mim-serverpack.zip';
/** Folders a previous modpack leaves behind that would load alongside the new one. */
export const WIPE = ['mods', 'config', 'defaultconfigs', 'kubejs', 'scripts', 'libraries', TEMP_DIR, SERVER_PACK_ZIP];

const join = (dir: string, name: string) => (dir === '/' ? name : `${dir.replace(/^\/+|\/+$/g, '')}/${name}`);

/** Java a Minecraft version needs, for a hint next to the server's current image. */
export const javaFor = (mc: string | null): number | null => {
    const m = mc?.match(/^(\d+)\.(\d+)(?:\.(\d+))?/);
    if (!m) return null;
    const [major, minor, patch] = [Number(m[1]), Number(m[2]), Number(m[3] || 0)];
    if (major >= 26) return 25;
    if (minor > 20 || (minor === 20 && patch >= 5)) return 21;
    if (minor >= 17) return 17;
    return 8;
};

/** Java version in a Docker image name such as ghcr.io/pterodactyl/yolks:java_21. */
export const javaFromImage = (image: string): number | null => {
    const m = image.match(/java[_-]?(\d+)|:(\d+)(?:-|$)/i);
    return m ? Number(m[1] || m[2]) : null;
};

/**
 * Waits until every expected file is in `dir`. With a known size it must match exactly
 * (Wings writes in place, so a partial file is smaller); with size 0 it must stop growing.
 */
export const waitForFiles = async (
    ops: FileOps,
    dir: string,
    expected: { fileName: string; size: number }[],
    timeoutMs: number,
    onProgress?: (done: number, total: number) => void
): Promise<void> => {
    const started = Date.now();
    let last = new Map<string, number>();
    // Wings queues a pull and fails it in the background (a redirect, a 403), so a file that
    // never shows up is the only sign. A pull that runs writes in place, so bytes keep moving.
    const STALL_POLLS = 60; // 2 minutes of 2 second polls
    let stalled = 0;
    let lastBytes = -1;
    while (Date.now() - started < timeoutMs) {
        if (++stalled > STALL_POLLS) {
            throw new Error(
                `Downloads into ${dir} stopped for 2 minutes. Wings probably refused a file; check the Wings log.`
            );
        }
        await ops.sleep(2000);
        let entries: Entry[];
        try {
            entries = await ops.list(dir);
        } catch {
            continue;
        }
        const sizes = new Map(entries.filter((e) => e.isFile).map((e) => [e.name, e.size]));
        const bytes = expected.reduce((sum, f) => sum + (sizes.get(f.fileName) ?? -1), 0);
        if (bytes !== lastBytes) {
            lastBytes = bytes;
            stalled = 0;
        }
        const done = expected.filter((f) => {
            const size = sizes.get(f.fileName);
            if (size === undefined) return false;
            return f.size > 0 ? size === f.size : size > 0 && last.get(f.fileName) === size;
        }).length;
        onProgress?.(done, expected.length);
        if (done === expected.length) return;
        last = sizes;
    }
    throw new Error(`Timed out waiting for downloads in ${dir}. They may still be running; check the file manager.`);
};

/** Waits until a directory stops changing (an extraction that outlived the panel's request timeout). */
export const waitStable = async (ops: FileOps, dir: string, timeoutMs: number): Promise<Entry[]> => {
    const started = Date.now();
    let last = '';
    let same = 0;
    while (Date.now() - started < timeoutMs) {
        const entries = await ops.list(dir).catch(() => [] as Entry[]);
        const sig = entries
            .map((e) => `${e.name}:${e.size}`)
            .sort()
            .join('|');
        same = sig === last ? same + 1 : 0;
        if (same >= 2) return entries;
        last = sig;
        await ops.sleep(2000);
    }
    throw new Error('Timed out waiting for the archive to finish extracting.');
};

/** Extract, tolerating the panel giving up on the request while Wings keeps working. */
const extract = async (ops: FileOps, dir: string, file: string): Promise<Entry[]> => {
    await ops.decompress(dir, file).catch(() => undefined);
    return waitStable(ops, dir, 20 * 60 * 1000);
};

/**
 * Moves everything in `from` into `to`. Folders that exist on both sides are merged;
 * a file in `from` replaces the file of the same name in `to`.
 */
export const mergeInto = async (ops: FileOps, from: string, to: string): Promise<void> => {
    const [src, dest] = await Promise.all([ops.list(from), ops.list(to).catch(() => [] as Entry[])]);
    const existing = new Map(dest.map((e) => [e.name, e]));
    const moves: { from: string; to: string }[] = [];
    for (const entry of src) {
        const there = existing.get(entry.name);
        if (there && !there.isFile && !entry.isFile) {
            await mergeInto(ops, join(from, entry.name), join(to, entry.name));
            continue;
        }
        if (there) await ops.remove(to, [entry.name]);
        moves.push({ from: join(from, entry.name), to: join(to, entry.name) });
    }
    if (moves.length) await ops.rename('/', moves);
};

/** Server packs often wrap everything in one folder ("ATM10-Server/"); lift its contents to the root. */
export const flatten = async (ops: FileOps, before: Set<string>): Promise<void> => {
    const added = (await ops.list('/')).filter((e) => !before.has(e.name));
    if (added.length === 1 && !added[0].isFile) {
        const inner = await ops.list(added[0].name);
        // Only when it looks like a server, not a single "mods" or "config" folder.
        if (inner.some((e) => e.name === 'mods' || /\.(jar|sh|bat)$/.test(e.name))) {
            await mergeInto(ops, added[0].name, '/');
            await ops.remove('/', [added[0].name]);
        }
    }
};

export interface Result {
    mods: number;
    warnings: string[];
}

export const installModpack = async (plan: InstallPlan, ops: FileOps, options: Options): Promise<Result> => {
    const { log } = options;
    const warnings: string[] = [];

    if (options.wipe) {
        const root = new Set((await ops.list('/')).map((e) => e.name));
        const gone = WIPE.filter((n) => root.has(n));
        if (gone.length) {
            log(`Removing ${gone.join(', ')}`);
            await ops.remove('/', gone);
        }
    }

    let mods = 0;
    if (plan.serverPack) {
        const pack = plan.serverPack;
        const before = new Set((await ops.list('/')).map((e) => e.name));
        log(`Downloading the server pack ${pack.fileName}`);
        await ops.pull(pack.url, '/', SERVER_PACK_ZIP);
        await waitForFiles(ops, '/', [{ fileName: SERVER_PACK_ZIP, size: pack.size }], 30 * 60 * 1000);
        log('Extracting the server pack');
        await extract(ops, '/', SERVER_PACK_ZIP);
        await ops.remove('/', [SERVER_PACK_ZIP]);
        before.add(SERVER_PACK_ZIP);
        await flatten(ops, before);
        mods = (await ops.list('mods').catch(() => [] as Entry[])).filter((e) => e.isFile).length;
    } else {
        log(`No server pack published: building the server from ${plan.mods.length} mods in the manifest`);
        await ops.mkdir('/', TEMP_DIR);
        await ops.pull(plan.packZip.url, TEMP_DIR, plan.packZip.fileName);
        await waitForFiles(ops, TEMP_DIR, [plan.packZip], 15 * 60 * 1000);
        const extracted = await extract(ops, TEMP_DIR, plan.packZip.fileName);
        if (extracted.some((e) => e.name === 'overrides' && !e.isFile)) {
            log('Copying the pack overrides (configs, scripts, defaults)');
            await mergeInto(ops, join(TEMP_DIR, 'overrides'), '/');
        }
        await ops.remove('/', [TEMP_DIR]);

        const root = await ops.list('/');
        if (!root.some((e) => e.name === 'mods' && !e.isFile)) await ops.mkdir('/', 'mods');
        log(`Downloading ${plan.mods.length} mods`);
        for (const mod of plan.mods) await ops.pull(mod.url, 'mods', mod.fileName);
        await waitForFiles(ops, 'mods', plan.mods, (10 + plan.mods.length) * 60 * 1000, (done, total) =>
            log(`Downloaded ${done} of ${total} mods`)
        );
        mods = plan.mods.length;
        if (plan.blocked.length)
            warnings.push(
                `${plan.blocked.length} mod(s) are not allowed to be downloaded by other apps. ` +
                    'Download them from CurseForge and upload them to /mods.'
            );
        if (plan.clientOnly.length) warnings.push(`${plan.clientOnly.length} client-only mod(s) were left out.`);
    }

    if (plan.loader && plan.minecraft && plan.loader.type !== 'quilt') {
        log(`Installing ${plan.loader.type} ${plan.loader.version} for Minecraft ${plan.minecraft}`);
        await ops.installLoader(plan.loader, plan.minecraft, options.jarFile);
    } else {
        warnings.push(
            plan.loader?.type === 'quilt'
                ? 'Quilt packs need the Quilt server installer, which this tool does not run. Install it from quiltmc.org.'
                : 'The pack does not name a mod loader; check the startup jar yourself.'
        );
    }

    log('Done');
    return { mods, warnings };
};
