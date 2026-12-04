/**
 * Modrinth API client.
 *
 * Called directly from the browser — Modrinth serves permissive CORS headers,
 * so the panel needs no proxy and no backend. Jars are never downloaded by the
 * browser; only metadata is fetched here, and the install itself is handed to
 * Wings via the files/pull endpoint.
 */
import { versionFamily } from '@/lib/mod-installer/detectServer';

const API = 'https://api.modrinth.com/v2';

export type SideSupport = 'required' | 'optional' | 'unsupported' | 'unknown';

export interface ModrinthProject {
    project_id: string;
    slug: string;
    title: string;
    description: string;
    author: string;
    downloads: number;
    follows: number;
    icon_url: string | null;
    categories: string[];
    /** Whether the mod does anything when installed on a server / on a client. */
    server_side?: SideSupport;
    client_side?: SideSupport;
    versions: string[];
    project_type?: string;
    latest_version?: string;
    license?: string;
    date_modified: string;
}

export interface ModrinthVersionFile {
    url: string;
    filename: string;
    primary: boolean;
    size: number;
}

export interface ModrinthDependency {
    project_id: string | null;
    version_id: string | null;
    file_name: string | null;
    dependency_type: 'required' | 'optional' | 'incompatible' | 'embedded';
}

export interface ModrinthVersion {
    id: string;
    project_id: string;
    name: string;
    version_number: string;
    game_versions: string[];
    loaders: string[];
    version_type: 'release' | 'beta' | 'alpha';
    downloads: number;
    date_published: string;
    files: ModrinthVersionFile[];
    dependencies: ModrinthDependency[];
}

const facet = (values: string[]) => `[${values.map((v) => `"${v}"`).join(',')}]`;

export interface SearchOptions {
    query: string;
    /** plugin, mod, modpack, datapack … */
    projectTypes: string[];
    /** Server software or mod loader, e.g. paper / fabric / neoforge. */
    loader?: string;
    /** Minecraft version to constrain results to. */
    gameVersion?: string;
    /**
     * Drop anything that does nothing when installed on a server.
     *
     * Most of the popular mod list is client-only rendering work — Sodium,
     * Iris, Entity Culling — and dropping those jars into /mods achieves
     * exactly nothing. Mods that run on both sides are kept: their server half
     * is what makes them work.
     */
    serverSideOnly?: boolean;
    limit?: number;
    offset?: number;
}

export const searchProjects = async ({
    query,
    projectTypes,
    loader,
    gameVersion,
    serverSideOnly = false,
    limit = 20,
    offset = 0,
}: SearchOptions): Promise<{ hits: ModrinthProject[]; total_hits: number }> => {
    // Facets are AND-ed between groups and OR-ed inside one, so each group is a
    // separate constraint.
    const facets: string[] = [facet(projectTypes.map((t) => `project_type:${t}`))];
    if (loader) facets.push(facet([`categories:${loader}`]));
    if (gameVersion) facets.push(facet([`versions:${gameVersion}`]));
    // Required OR optional — "optional" is how a mod that runs on both sides is
    // tagged, so excluding it would throw away most of what belongs here.
    if (serverSideOnly) facets.push(facet(['server_side:required', 'server_side:optional']));

    const params = new URLSearchParams({
        query,
        limit: String(limit),
        offset: String(offset),
        index: query ? 'relevance' : 'downloads',
        facets: `[${facets.join(',')}]`,
    });

    const res = await fetch(`${API}/search?${params.toString()}`);
    if (!res.ok) throw new Error(`Modrinth search failed (${res.status})`);

    return res.json();
};

export const getProjectVersions = async (
    idOrSlug: string,
    loader?: string,
    gameVersion?: string
): Promise<ModrinthVersion[]> => {
    const params = new URLSearchParams();
    if (loader) params.set('loaders', facet([loader]));
    if (gameVersion) params.set('game_versions', facet([gameVersion]));

    const qs = params.toString();
    const res = await fetch(`${API}/project/${idOrSlug}/version${qs ? `?${qs}` : ''}`);
    if (!res.ok) throw new Error(`Could not load versions (${res.status})`);

    return res.json();
};

export const getVersion = async (id: string): Promise<ModrinthVersion> => {
    const res = await fetch(`${API}/version/${id}`);
    if (!res.ok) throw new Error(`Could not load version ${id} (${res.status})`);

    return res.json();
};

export const getProject = async (idOrSlug: string): Promise<ModrinthProject> => {
    const res = await fetch(`${API}/project/${idOrSlug}`);
    if (!res.ok) throw new Error(`Could not load project ${idOrSlug} (${res.status})`);

    const data = await res.json();
    // The project endpoint calls the id "id" while search calls it project_id.
    return { ...data, project_id: data.id ?? data.project_id, author: data.author ?? '' };
};

const postHashes = async (path: string, body: Record<string, unknown>): Promise<Record<string, ModrinthVersion>> => {
    // ponytail: no User-Agent header, browsers refuse to set it on fetch.
    const res = await fetch(`${API}${path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ...body, algorithm: 'sha1' }),
    });
    if (!res.ok) throw new Error(`Modrinth lookup failed (${res.status})`);

    return res.json();
};

/** Version each file hash belongs to. Hashes Modrinth does not know are absent. */
export const getVersionsByHashes = (hashes: string[]): Promise<Record<string, ModrinthVersion>> =>
    postHashes('/version_files', { hashes });

/** Newest version per hash for the given loaders and, optionally, Minecraft version. */
export const getLatestByHashes = (
    hashes: string[],
    loaders: string[],
    gameVersion?: string
): Promise<Record<string, ModrinthVersion>> =>
    postHashes('/version_files/update', {
        hashes,
        loaders,
        ...(gameVersion ? { game_versions: [gameVersion] } : {}),
    });

/** Primary downloadable file for a version, falling back to the first file. */
export const primaryFile = (version: ModrinthVersion): ModrinthVersionFile | undefined =>
    version.files.find((f) => f.primary) ?? version.files[0];

export const formatDownloads = (n: number): string => {
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
    return String(n);
};

export type MatchQuality = 'exact' | 'family' | 'any';

export interface VersionChoice {
    version: ModrinthVersion;
    quality: MatchQuality;
    /** Sentence explaining the pick, shown next to the install button. */
    reason: string;
}

const TYPE_RANK: Record<ModrinthVersion['version_type'], number> = { release: 0, beta: 1, alpha: 2 };

const published = (v: ModrinthVersion) => new Date(v.date_published).getTime() || 0;

/** Stable ordering: releases before pre-releases, then newest first. */
const byPreference = (a: ModrinthVersion, b: ModrinthVersion) =>
    TYPE_RANK[a.version_type] - TYPE_RANK[b.version_type] || published(b) - published(a);

export interface PickOptions {
    gameVersion?: string | null;
    loader?: string | null;
}

/**
 * Picks the build to install for a server without asking the user.
 *
 * Preference order is exact Minecraft version, then any build for the same
 * release family (a 1.21.1 mod normally runs on 1.21.4), then the newest build
 * that exists at all. The quality is returned alongside so the UI can say when
 * it settled for something looser rather than silently installing a mismatch —
 * a mod for the wrong version does not fail to download, it fails at boot.
 */
export const pickBestVersion = (
    versions: ModrinthVersion[],
    { gameVersion, loader }: PickOptions
): VersionChoice | null => {
    if (!versions.length) return null;

    const candidates = loader
        ? versions.filter((v) => v.loaders.map((l) => l.toLowerCase()).includes(loader.toLowerCase()))
        : versions.slice();

    const pool = candidates.length ? candidates : versions;

    if (gameVersion) {
        const exact = pool.filter((v) => v.game_versions.includes(gameVersion)).sort(byPreference);
        if (exact.length) {
            return { version: exact[0], quality: 'exact', reason: `Built for Minecraft ${gameVersion}.` };
        }

        const family = versionFamily(gameVersion);
        const sameFamily = pool
            .filter((v) => v.game_versions.some((g) => versionFamily(g) === family))
            .sort(byPreference);
        if (sameFamily.length) {
            const closest = sameFamily[0];
            return {
                version: closest,
                quality: 'family',
                reason: `No build for ${gameVersion}; this one targets ${closest.game_versions
                    .filter((g) => versionFamily(g) === family)
                    .slice(0, 3)
                    .join(', ')}.`,
            };
        }
    }

    const newest = pool.slice().sort(byPreference)[0];
    return {
        version: newest,
        quality: 'any',
        reason: gameVersion
            ? `Nothing published for ${gameVersion}. Newest build targets ${newest.game_versions.slice(-3).join(', ')}.`
            : `Newest build, targeting ${newest.game_versions.slice(-3).join(', ')}.`,
    };
};

export interface ResolvedDependency {
    project: ModrinthProject;
    version: ModrinthVersion;
    file: ModrinthVersionFile;
}

/**
 * Required dependencies for a version, already resolved to a downloadable file.
 *
 * Most Fabric and NeoForge mods depend on Fabric API or similar; installing the
 * mod without them produces a server that starts and then dies inside the mod
 * loader, which reads as "the installer is broken". Only direct requirements
 * are followed — Modrinth's graph is shallow in practice and one level keeps
 * the request count to a handful.
 */
export const resolveRequiredDependencies = async (
    version: ModrinthVersion,
    { gameVersion, loader }: PickOptions
): Promise<ResolvedDependency[]> => {
    const required = version.dependencies.filter(
        (d) => d.dependency_type === 'required' && (d.version_id || d.project_id)
    );

    const seen = new Set<string>([version.project_id]);
    const resolved: ResolvedDependency[] = [];

    for (const dependency of required) {
        try {
            let target: ModrinthVersion | null = null;

            if (dependency.version_id) {
                target = await getVersion(dependency.version_id);
            } else if (dependency.project_id) {
                const options = await getProjectVersions(dependency.project_id, loader ?? undefined);
                target = pickBestVersion(options, { gameVersion, loader })?.version ?? null;
            }

            if (!target || seen.has(target.project_id)) continue;
            seen.add(target.project_id);

            const file = primaryFile(target);
            if (!file) continue;

            resolved.push({ project: await getProject(target.project_id), version: target, file });
        } catch {
            // A dependency that cannot be resolved is reported by its absence
            // rather than blocking the install the user actually asked for.
        }
    }

    return resolved;
};
