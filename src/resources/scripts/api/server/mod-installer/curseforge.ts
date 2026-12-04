import http from '@/api/http';

/** A CurseForge modpack as the panel's proxy returns it (no API key ever reaches the browser). */
export interface Modpack {
    id: number;
    name: string;
    summary: string;
    slug: string;
    url: string | null;
    logo: string | null;
    downloads: number;
    authors: string[];
    gameVersions: string[];
}

export interface ModpackFile {
    id: number;
    name: string;
    date: string | null;
    release: 'release' | 'beta' | 'alpha';
    gameVersions: string[];
    hasServerPack: boolean;
}

export interface Download {
    url: string;
    fileName: string;
    size: number;
}

export interface Listed {
    name: string;
    url: string | null;
}

export type LoaderType = 'forge' | 'neoforge' | 'fabric' | 'quilt';

/** Everything needed to install one pack version; see CurseForgeClient::installPlan(). */
export interface InstallPlan {
    pack: { name: string; fileId: number };
    minecraft: string | null;
    loader: { type: LoaderType; version: string } | null;
    packZip: Download;
    serverPack: Download | null;
    mods: (Download & { name: string })[];
    blocked: (Listed & { fileName: string })[];
    clientOnly: Listed[];
}

const base = (uuid: string) => `/api/client/servers/${uuid}/mod-installer/curseforge`;

export const getCurseForgeStatus = async (uuid: string): Promise<boolean> =>
    (await http.get(base(uuid))).data.configured === true;

export const searchModpacks = async (
    uuid: string,
    query: string,
    version: string | null,
    page = 0
): Promise<{ items: Modpack[]; total: number }> =>
    (
        await http.get(`${base(uuid)}/modpacks`, {
            params: { q: query || undefined, version: version || undefined, page },
        })
    ).data;

export const getModpackFiles = async (uuid: string, pack: number): Promise<ModpackFile[]> =>
    (await http.get(`${base(uuid)}/modpacks/${pack}/files`)).data.data;

export const getInstallPlan = async (uuid: string, pack: number, file: number): Promise<InstallPlan> =>
    (await http.get(`${base(uuid)}/modpacks/${pack}/files/${file}`, { timeout: 180000 })).data;
