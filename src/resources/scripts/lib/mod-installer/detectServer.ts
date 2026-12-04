/**
 * Works out what software a server is actually running.
 *
 * Everything here is read from the server itself rather than assumed from the
 * egg. Eggs lie: MINECRAFT_VERSION is frequently "latest", a Paper egg is
 * routinely reused to run Fabric, and a server upgraded through the version
 * page no longer matches whatever it was created as. Getting this wrong means
 * offering someone a Fabric mod for a Paper server, so the guess is built out
 * of several independent signals and each one records where it came from.
 *
 * Signals, cheapest first:
 *   1. The startup command. Free, and Forge and NeoForge spell out their exact
 *      version inside it.
 *   2. The root directory listing. One request, and the jar filenames written
 *      by every launcher carry the Minecraft version.
 *   3. version_history.json. Paper, Purpur and Folia write it on every boot.
 *   4. logs/latest.log. Last resort and size-gated, but it is the one file that
 *      names the version for any server that has started once.
 */
import loadDirectory, { FileObject } from '@/api/server/files/loadDirectory';
import getFileContents from '@/api/server/files/getFileContents';

export type LoaderId =
    | 'paper'
    | 'purpur'
    | 'spigot'
    | 'bukkit'
    | 'folia'
    | 'velocity'
    | 'waterfall'
    | 'bungeecord'
    | 'fabric'
    | 'quilt'
    | 'forge'
    | 'neoforge'
    | 'vanilla';

/** Loaders that load jars out of /mods. */
export const MOD_LOADERS: LoaderId[] = ['fabric', 'forge', 'neoforge', 'quilt'];

/** Loaders that load jars out of /plugins. */
export const PLUGIN_LOADERS: LoaderId[] = [
    'paper',
    'purpur',
    'spigot',
    'bukkit',
    'folia',
    'velocity',
    'waterfall',
    'bungeecord',
];

export const LOADER_LABELS: Record<LoaderId, string> = {
    paper: 'Paper',
    purpur: 'Purpur',
    spigot: 'Spigot',
    bukkit: 'Bukkit',
    folia: 'Folia',
    velocity: 'Velocity',
    waterfall: 'Waterfall',
    bungeecord: 'BungeeCord',
    fabric: 'Fabric',
    quilt: 'Quilt',
    forge: 'Forge',
    neoforge: 'NeoForge',
    vanilla: 'Vanilla',
};

export interface Detection {
    loader: LoaderId | null;
    mcVersion: string | null;
    /** Where the loader was read from, for the "how do you know" line in the UI. */
    loaderSource: string | null;
    /** Where the Minecraft version was read from. */
    versionSource: string | null;
}

export const emptyDetection: Detection = {
    loader: null,
    mcVersion: null,
    loaderSource: null,
    versionSource: null,
};

/**
 * Minecraft versions look like 1.21.4 up to 1.21.x and like 26.1.2 after the
 * numbering changed, so both shapes have to match. Snapshots (26.3-pre-2) keep
 * only their numeric head, which is what Modrinth indexes them under anyway.
 */
const VERSION_RE = /(?:^|[^\d.])(\d{1,2}\.\d{1,2}(?:\.\d{1,3})?)(?![\d.])/;

export const parseMcVersion = (input: string | null | undefined): string | null => {
    const match = VERSION_RE.exec(input ?? '');
    return match ? match[1] : null;
};

/**
 * NeoForge numbers itself after the Minecraft version it targets with the
 * leading "1." dropped: 21.1.65 is 1.21.1, and under the new numbering
 * 26.1.2.103 is 26.1.2.
 */
export const mcFromNeoforge = (neoforge: string): string | null => {
    const parts = neoforge.split('.').map((n) => parseInt(n, 10));
    if (parts.length < 2 || parts.some((n) => isNaN(n))) return null;

    if (parts[0] >= 26) return parts[2] ? `${parts[0]}.${parts[1]}.${parts[2]}` : `${parts[0]}.${parts[1]}`;
    return parts[1] ? `1.${parts[0]}.${parts[1]}` : `1.${parts[0]}`;
};

/**
 * Minecraft version out of a jar filename.
 *
 * Filenames carry several dotted numbers — fabric-server-mc.26.2-loader.0.19.5
 * names three — so a general scan picks the wrong one. Each launcher writes the
 * game version in a fixed position instead: after "-mc." for Fabric and Quilt,
 * and as the first component after the software name for everything else.
 */
export const mcVersionFromJar = (filename: string): string | null => {
    const modded = /-mc\.?(\d[\d.]*)-/.exec(filename);
    if (modded) return parseMcVersion(modded[1]);

    // neoforge-21.1.255-installer.jar names its own version, not Minecraft's.
    const neoforge = /^neoforge-(\d[\d.]*)/i.exec(filename);
    if (neoforge) return mcFromNeoforge(neoforge[1].replace(/\.$/, ''));

    const named = /^[A-Za-z]+[-.](\d[\d.]*?)(?:-|\.jar$)/.exec(filename);
    return named ? parseMcVersion(named[1]) : null;
};

/**
 * A jar name without its versions: fabric-api-0.116.17+1.21.1.jar -> fabric-api.
 * Two jars with one stem are two versions of one mod.
 * ponytail: filename heuristic; hash both against Modrinth if a mod renames itself between versions.
 */
export const jarStem = (filename: string): string =>
    filename
        .toLowerCase()
        .replace(/\.disabled$/, '')
        .replace(/\.jar$/, '')
        .split(/[-_+](?=v?\d|mc\d)/)[0];

/** 1.21.4 -> 1.21, 26.1.2 -> 26.1. Used to fall back to a compatible sibling. */
export const versionFamily = (version: string): string => {
    const parts = version.split('.');
    return parts.length > 2 ? parts.slice(0, 2).join('.') : version;
};

/** Loader implied by a jar or directory name, if the name gives it away. */
const loaderFromName = (name: string): LoaderId | null => {
    const lower = name.toLowerCase();
    if (/^\.?fabric(-|$)/.test(lower)) return 'fabric';
    if (/^\.?quilt(-|$)/.test(lower)) return 'quilt';
    if (/^neoforge/.test(lower)) return 'neoforge';
    if (/^forge-/.test(lower)) return 'forge';
    if (/^paper[-.]/.test(lower)) return 'paper';
    if (/^purpur[-.]/.test(lower)) return 'purpur';
    if (/^folia[-.]/.test(lower)) return 'folia';
    if (/^velocity[-.]/.test(lower)) return 'velocity';
    if (/^waterfall[-.]/.test(lower)) return 'waterfall';
    if (/^(bungeecord|bungee)[-.]/.test(lower)) return 'bungeecord';
    if (/^(spigot|craftbukkit)[-.]/.test(lower)) return 'spigot';
    return null;
};

interface Signal {
    loader?: LoaderId | null;
    mcVersion?: string | null;
    source: string;
}

/** Reads whatever the startup command gives away. Costs no requests. */
export const detectFromInvocation = (invocation: string): Signal | null => {
    if (!invocation) return null;

    // Forge and NeoForge boot through an args file whose path is the version.
    const forge = /net\/minecraftforge\/forge\/([\w.]+)-([\w.]+)/.exec(invocation);
    if (forge) return { loader: 'forge', mcVersion: parseMcVersion(forge[1]), source: 'the startup command' };

    const neo = /net\/neoforged\/neoforge\/([\w.]+)/.exec(invocation);
    if (neo) return { loader: 'neoforge', mcVersion: mcFromNeoforge(neo[1]), source: 'the startup command' };

    // Otherwise the jar named in the command is the same name as on disk.
    const jar = /([\w.-]+\.jar)/.exec(invocation);
    if (jar) {
        const loader = loaderFromName(jar[1]);
        if (loader) return { loader, mcVersion: mcVersionFromJar(jar[1]), source: 'the startup command' };
    }

    return null;
};

/** Reads the root listing: jar names, and the directories a loader creates. */
export const detectFromRoot = (files: FileObject[]): Signal[] => {
    const found: Signal[] = [];

    for (const file of files) {
        if (!file.isFile || !file.name.toLowerCase().endsWith('.jar')) continue;

        const loader = loaderFromName(file.name);
        if (loader) found.push({ loader, mcVersion: mcVersionFromJar(file.name), source: file.name });
    }

    // A jar renamed to server.jar hides its identity; the launcher's own
    // directories do not.
    const names = files.map((f) => f.name.toLowerCase());
    if (!found.length) {
        if (names.includes('.fabric')) found.push({ loader: 'fabric', source: 'the .fabric directory' });
        else if (names.includes('.quilt')) found.push({ loader: 'quilt', source: 'the .quilt directory' });
    }

    return found;
};

const readVersionHistory = async (uuid: string): Promise<Signal | null> => {
    try {
        const raw = await getFileContents(uuid, '/version_history.json');
        // {"currentVersion":"1.21.4-100-abcdef (MC: 1.21.4)"}
        const current = JSON.parse(raw)?.currentVersion ?? '';
        const mc = /MC:\s*([\w.-]+)/.exec(current);
        const version = parseMcVersion(mc ? mc[1] : current);
        return version ? { mcVersion: version, source: 'version_history.json' } : null;
    } catch {
        return null;
    }
};

const readLatestLog = async (uuid: string, size: number): Promise<Signal | null> => {
    // A busy server's log runs to hundreds of megabytes and the contents
    // endpoint has no range support, so only read a small one.
    if (size <= 0 || size > 2 * 1024 * 1024) return null;

    try {
        const raw = await getFileContents(uuid, '/logs/latest.log');
        const head = raw.slice(0, 60000);
        const result: Signal = { source: 'logs/latest.log' };

        const version = /Starting minecraft server version ([\w.-]+)/i.exec(head);
        if (version) result.mcVersion = parseMcVersion(version[1]);

        // Ordered by how specific each line is. A server's own banner is
        // unambiguous; a loader name mentioned anywhere in the log is not, so
        // those are only consulted once no banner has matched.
        if (/with Fabric Loader/i.test(head)) result.loader = 'fabric';
        else if (/with Quilt Loader/i.test(head)) result.loader = 'quilt';
        else if (/This server is running Purpur/i.test(head)) result.loader = 'purpur';
        else if (/This server is running Paper/i.test(head)) result.loader = 'paper';
        else if (/NeoForge|neoforged/i.test(head)) result.loader = 'neoforge';
        else if (/Forge Mod Loader|MinecraftForge|ModLauncher running/i.test(head)) result.loader = 'forge';

        // Fabric and Quilt name the Minecraft version in their own banner too.
        if (!result.mcVersion) {
            const modded = /Loading Minecraft ([\w.-]+) with (?:Fabric|Quilt) Loader/i.exec(head);
            if (modded) result.mcVersion = parseMcVersion(modded[1]);
        }

        return result.loader || result.mcVersion ? result : null;
    } catch {
        return null;
    }
};

export interface DetectInput {
    uuid: string;
    invocation: string;
    /** Egg variables, used only when the files say nothing. */
    variables: { envVariable: string; serverValue: string | null; defaultValue: string }[];
}

const eggVersion = (variables: DetectInput['variables']): string | null => {
    const variable = variables.find((v) => /MINECRAFT_VERSION|MC_VERSION|VANILLA_VERSION/i.test(v.envVariable));
    const value = variable?.serverValue || variable?.defaultValue || '';
    return value && value !== 'latest' ? parseMcVersion(value) : null;
};

/**
 * Best guess at the loader and Minecraft version, strongest evidence first.
 * Never throws: an unreadable server simply detects as nothing and the caller
 * falls back to asking the user.
 */
export const detectServer = async ({ uuid, invocation, variables }: DetectInput): Promise<Detection> => {
    const detection: Detection = { ...emptyDetection };

    const take = (signal: Signal | null | undefined) => {
        if (!signal) return;
        if (!detection.loader && signal.loader) {
            detection.loader = signal.loader;
            detection.loaderSource = signal.source;
        }
        if (!detection.mcVersion && signal.mcVersion) {
            detection.mcVersion = signal.mcVersion;
            detection.versionSource = signal.source;
        }
    };

    take(detectFromInvocation(invocation));

    let root: FileObject[] = [];
    try {
        root = await loadDirectory(uuid, '/');
    } catch {
        // No file permission, or the server has never been installed.
    }

    for (const signal of detectFromRoot(root)) take(signal);

    const names = root.map((f) => f.name.toLowerCase());
    if (!detection.mcVersion && names.includes('version_history.json')) {
        take(await readVersionHistory(uuid));
    }

    if ((!detection.loader || !detection.mcVersion) && names.includes('logs')) {
        let logs: FileObject[] = [];
        try {
            logs = await loadDirectory(uuid, '/logs');
        } catch {
            logs = [];
        }
        const latest = logs.find((f) => f.name === 'latest.log');
        if (latest) take(await readLatestLog(uuid, latest.size));
    }

    // Directory layout is the weakest signal — it names the family, not the
    // loader — so it only fills a gap nothing else could.
    if (!detection.loader) {
        if (names.includes('mods')) take({ loader: 'fabric', source: 'the mods directory' });
        else if (names.includes('plugins')) take({ loader: 'paper', source: 'the plugins directory' });
    }

    if (!detection.mcVersion) {
        const version = eggVersion(variables);
        if (version) take({ mcVersion: version, source: 'the egg configuration' });
    }

    return detection;
};

export const supportsMods = (loader: LoaderId | null): boolean => !!loader && MOD_LOADERS.includes(loader);
export const supportsPlugins = (loader: LoaderId | null): boolean => !!loader && PLUGIN_LOADERS.includes(loader);

export default detectServer;
