/**
 * Update checker for installed plugin and mod jars.
 *
 * There is no manifest of what was installed from where, so jars are identified
 * by content: each one is hashed in the browser (SHA-1) and Modrinth is asked
 * which version that hash belongs to and what the newest build is. Jars from
 * anywhere else simply do not match and are left out.
 */
import { FileObject } from '@/api/server/files/loadDirectory';
import getFileDownloadUrl from '@/api/server/files/getFileDownloadUrl';
import { getLatestByHashes, getVersionsByHashes, ModrinthVersion } from '@/lib/mod-installer/modrinth';
import { LoaderId } from '@/lib/mod-installer/detectServer';

// ponytail: hashing downloads every jar through the browser, so cap it. Jars over
// 15 MB are skipped and a check stops after 100 MB. Hashes are cached per file,
// so a second run only pays for jars that changed. Raise the caps if it bites.
export const MAX_JAR_BYTES = 15 * 1024 * 1024;
export const MAX_TOTAL_BYTES = 100 * 1024 * 1024;
const RESULT_TTL_MS = 24 * 60 * 60 * 1000;

export interface InstalledJar {
    file: string;
    hash: string;
    current: ModrinthVersion;
}

export interface UpdateInfo {
    file: string;
    current: ModrinthVersion;
    latest: ModrinthVersion;
    /** The newest build does not list the server's Minecraft version. */
    incompatible: boolean;
}

const store = {
    get: (key: string): string | null => {
        try {
            return localStorage.getItem(key);
        } catch {
            return null;
        }
    },
    set: (key: string, value: string) => {
        try {
            localStorage.setItem(key, value);
        } catch {
            // Storage is only a cache; running without it is fine.
        }
    },
};

/**
 * Loaders whose builds also run on the given server software. Plenty of Paper
 * plugins are published to Modrinth as plain spigot or bukkit builds, Quilt runs
 * Fabric mods, and Waterfall is a BungeeCord fork.
 */
export const compatibleLoaders = (loader: LoaderId): string[] => {
    switch (loader) {
        case 'purpur':
            return ['purpur', 'paper', 'spigot', 'bukkit'];
        case 'paper':
            return ['paper', 'spigot', 'bukkit'];
        case 'spigot':
            return ['spigot', 'bukkit'];
        case 'waterfall':
            return ['waterfall', 'bungeecord'];
        case 'quilt':
            return ['quilt', 'fabric'];
        default:
            return [loader];
    }
};

const hex = (buf: ArrayBuffer) =>
    Array.from(new Uint8Array(buf))
        .map((b) => b.toString(16).padStart(2, '0'))
        .join('');

const hashKey = (uuid: string, file: FileObject) =>
    `gh:jarhash:${uuid}:${file.name}:${file.size}:${file.modifiedAt?.getTime() ?? 0}`;

/** Hashes one jar. Returns null for jars over the size cap. */
export const hashFile = async (uuid: string, directory: string, file: FileObject): Promise<string | null> => {
    if (file.size > MAX_JAR_BYTES) return null;

    const key = hashKey(uuid, file);
    const cached = store.get(key);
    if (cached) return cached;

    const url = await getFileDownloadUrl(uuid, `${directory.replace(/\/$/, '')}/${file.name}`);
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Could not read ${file.name} (${res.status})`);

    const digest = hex(await crypto.subtle.digest('SHA-1', await res.arrayBuffer()));
    store.set(key, digest);

    return digest;
};

/** Hashes every jar, honouring the caps. `skipped` counts jars that were not hashed. */
export const hashJars = async (
    uuid: string,
    directory: string,
    files: FileObject[],
    onProgress?: (done: number, total: number) => void
): Promise<{ hashes: Array<{ file: string; hash: string }>; skipped: number }> => {
    const hashes: Array<{ file: string; hash: string }> = [];
    let skipped = 0;
    let downloaded = 0;

    for (let i = 0; i < files.length; i++) {
        onProgress?.(i, files.length);
        const file = files[i];

        // Cached hashes cost nothing, only real downloads count against the budget.
        const free = store.get(hashKey(uuid, file)) !== null;
        if (!free && downloaded + file.size > MAX_TOTAL_BYTES) {
            skipped++;
            continue;
        }

        const hash = await hashFile(uuid, directory, file);
        if (!hash) {
            skipped++;
            continue;
        }
        if (!free) downloaded += file.size;
        hashes.push({ file: file.name, hash });
    }
    onProgress?.(files.length, files.length);

    return { hashes, skipped };
};

const published = (v: ModrinthVersion) => new Date(v.date_published).getTime() || 0;

/**
 * Turns Modrinth's answers into the list of jars worth acting on.
 *
 * `compatible` holds the newest build per hash that matches the server's loader
 * and Minecraft version, `newest` the newest build for the loader on any
 * version. A newer `compatible` build is an update. When there is none but
 * `newest` is newer than what is installed, the author has moved on to another
 * Minecraft version, which is reported as incompatible rather than offered.
 */
export const diffUpdates = (
    installed: InstalledJar[],
    compatible: Record<string, ModrinthVersion>,
    newest: Record<string, ModrinthVersion>,
    mcVersion: string
): UpdateInfo[] => {
    const out: UpdateInfo[] = [];

    for (const { file, hash, current } of installed) {
        const isNewer = (v?: ModrinthVersion): v is ModrinthVersion =>
            !!v && v.id !== current.id && published(v) > published(current);

        const fit = compatible[hash];
        if (isNewer(fit)) {
            out.push({ file, current, latest: fit, incompatible: !fit.game_versions.includes(mcVersion) });
            continue;
        }

        const other = newest[hash];
        if (isNewer(other) && !other.game_versions.includes(mcVersion)) {
            out.push({ file, current, latest: other, incompatible: true });
        }
    }

    return out;
};

export interface CheckResult {
    updates: UpdateInfo[];
    /** Jars that could not be hashed because of the size caps. */
    skipped: number;
    checkedAt: number;
}

const resultKey = (uuid: string, directory: string) => `gh:updates:${uuid}:${directory}`;

export const loadCachedResult = (uuid: string, directory: string): CheckResult | null => {
    const raw = store.get(resultKey(uuid, directory));
    if (!raw) return null;

    try {
        const parsed = JSON.parse(raw) as CheckResult;
        return Date.now() - parsed.checkedAt < RESULT_TTL_MS ? parsed : null;
    } catch {
        return null;
    }
};

export const saveCachedResult = (uuid: string, directory: string, result: CheckResult) =>
    store.set(resultKey(uuid, directory), JSON.stringify(result));

/** Full check: hash, identify, ask for the newest builds, diff. */
export const checkForUpdates = async (
    uuid: string,
    directory: string,
    files: FileObject[],
    loader: LoaderId,
    mcVersion: string,
    onProgress?: (done: number, total: number) => void
): Promise<CheckResult> => {
    // ponytail: disabled jars are not checked, updating one would re-enable it.
    const jars = files.filter((f) => f.name.endsWith('.jar'));
    const { hashes, skipped } = await hashJars(uuid, directory, jars, onProgress);

    let updates: UpdateInfo[] = [];
    if (hashes.length) {
        const all = hashes.map((h) => h.hash);
        const known = await getVersionsByHashes(all);
        const installed = hashes.filter((h) => known[h.hash]).map((h) => ({ ...h, current: known[h.hash] }));

        if (installed.length) {
            const ids = installed.map((i) => i.hash);
            const loaders = compatibleLoaders(loader);
            const [compatible, newest] = await Promise.all([
                getLatestByHashes(ids, loaders, mcVersion),
                getLatestByHashes(ids, loaders),
            ]);
            updates = diffUpdates(installed, compatible, newest, mcVersion);
        }
    }

    const result = { updates, skipped, checkedAt: Date.now() };
    saveCachedResult(uuid, directory, result);

    return result;
};
