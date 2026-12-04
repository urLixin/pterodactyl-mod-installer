import {
    Entry,
    FileOps,
    flatten,
    installModpack,
    javaFor,
    javaFromImage,
    mergeInto,
    SERVER_PACK_ZIP,
    TEMP_DIR,
} from '@/lib/mod-installer/modpack';
import type { InstallPlan } from '@/api/server/mod-installer/curseforge';

/** An in-memory server: path -> size for files, path -> -1 for folders. */
class FakeServer implements FileOps {
    files = new Map<string, number>();
    /** What decompress produces: archive path -> files it contains (relative to its folder). */
    archives = new Map<string, Record<string, number>>();
    pulls: { url: string; dir: string; filename: string }[] = [];
    loader: string | null = null;

    constructor(initial: Record<string, number> = {}) {
        Object.entries(initial).forEach(([p, s]) => this.put(p, s));
    }

    private norm = (p: string) => p.replace(/^\/+|\/+$/g, '');
    private put(path: string, size: number) {
        const parts = this.norm(path).split('/');
        for (let i = 1; i < parts.length; i++) this.files.set(parts.slice(0, i).join('/'), -1);
        this.files.set(parts.join('/'), size);
    }

    async list(dir: string): Promise<Entry[]> {
        const d = this.norm(dir);
        if (d && this.files.get(d) !== -1) throw new Error('no such dir ' + d);
        const out: Entry[] = [];
        this.files.forEach((size, p) => {
            const rest = d ? (p.startsWith(d + '/') ? p.slice(d.length + 1) : null) : p;
            if (rest && !rest.includes('/')) out.push({ name: rest, size: Math.max(size, 0), isFile: size >= 0 });
        });
        return out;
    }
    async pull(url: string, dir: string, filename: string) {
        this.pulls.push({ url, dir, filename });
        this.put(`${this.norm(dir)}/${filename}`, Number(new URL(url).searchParams.get('size') || 1));
    }
    async decompress(dir: string, file: string) {
        const d = this.norm(dir);
        const contents = this.archives.get(d ? `${d}/${file}` : file) || {};
        Object.entries(contents).forEach(([p, s]) => this.put(d ? `${d}/${p}` : p, s));
    }
    async rename(root: string, moves: { from: string; to: string }[]) {
        for (const { from, to } of moves) {
            const f = this.norm(from);
            if (this.files.has(this.norm(to))) throw new Error('exists ' + to);
            [...this.files.entries()]
                .filter(([p]) => p === f || p.startsWith(f + '/'))
                .forEach(([p, s]) => {
                    this.files.delete(p);
                    this.put(this.norm(to) + p.slice(f.length), s);
                });
        }
    }
    async remove(dir: string, names: string[]) {
        const d = this.norm(dir);
        for (const n of names) {
            const target = d ? `${d}/${n}` : n;
            [...this.files.keys()]
                .filter((p) => p === target || p.startsWith(target + '/'))
                .forEach((p) => this.files.delete(p));
        }
    }
    async mkdir(root: string, name: string) {
        this.put(this.norm(root) ? `${this.norm(root)}/${name}` : name, -1);
    }
    async installLoader(loader: { type: string; version: string }, mc: string, jar: string) {
        this.loader = `${loader.type}-${loader.version}@${mc}->${jar}`;
    }
    sleep = () => Promise.resolve();
    paths = () => [...this.files.keys()].sort();
}

const url = (name: string, size: number) => `https://edge.forgecdn.net/files/${name}?size=${size}`;
const plan = (over: Partial<InstallPlan>): InstallPlan => ({
    pack: { name: 'Test Pack 1.0', fileId: 1 },
    minecraft: '1.21.1',
    loader: { type: 'neoforge', version: '21.1.77' },
    packZip: { url: url('pack.zip', 50), fileName: 'pack.zip', size: 50 },
    serverPack: null,
    mods: [],
    blocked: [],
    clientOnly: [],
    ...over,
});
const options = { wipe: false, jarFile: 'server.jar', log: () => undefined };

describe('@/lib/mod-installer/modpack.ts', function () {
    it('maps Minecraft versions to the Java they need', function () {
        expect(javaFor('1.16.5')).toBe(8);
        expect(javaFor('1.18.2')).toBe(17);
        expect(javaFor('1.20.4')).toBe(17);
        expect(javaFor('1.20.5')).toBe(21);
        expect(javaFor('1.21.1')).toBe(21);
        expect(javaFor('26.1')).toBe(25);
        expect(javaFor(null)).toBeNull();
    });

    it('reads the Java version from a docker image', function () {
        expect(javaFromImage('ghcr.io/pterodactyl/yolks:java_21')).toBe(21);
        expect(javaFromImage('ghcr.io/pterodactyl/yolks:java_8')).toBe(8);
        expect(javaFromImage('eclipse-temurin:17-jre')).toBe(17);
        expect(javaFromImage('ghcr.io/parkervcp/yolks:debian')).toBeNull();
    });

    it('merges folders and replaces files that exist on both sides', async function () {
        const s = new FakeServer({
            'config/a.toml': 1,
            'config/keep.toml': 2,
            'src/config/a.toml': 9,
            'src/eula.txt': 3,
        });
        await mergeInto(s, 'src', '/');
        expect(s.files.get('config/a.toml')).toBe(9);
        expect(s.files.get('config/keep.toml')).toBe(2);
        expect(s.files.get('eula.txt')).toBe(3);
    });

    it('lifts a single wrapping folder to the root, but not a lone mods folder', async function () {
        const s = new FakeServer({ 'server.properties': 1, 'Pack-Server/mods/a.jar': 5, 'Pack-Server/run.sh': 1 });
        await flatten(s, new Set(['server.properties']));
        expect(s.paths()).toEqual(['mods', 'mods/a.jar', 'run.sh', 'server.properties']);

        const t = new FakeServer({ 'config/x.toml': 1 });
        await flatten(t, new Set());
        expect(t.paths()).toEqual(['config', 'config/x.toml']);
    });

    it('installs a server pack: download, extract, flatten, loader', async function () {
        const s = new FakeServer({ 'server.properties': 1, 'mods/old.jar': 1 });
        s.archives.set(SERVER_PACK_ZIP, {
            'ATM-Server/mods/a.jar': 5,
            'ATM-Server/mods/b.jar': 6,
            'ATM-Server/startserver.sh': 1,
        });
        const result = await installModpack(
            plan({ serverPack: { url: url('server.zip', 100), fileName: 'server.zip', size: 100 } }),
            s,
            { ...options, wipe: true }
        );
        expect(s.paths()).toEqual(['mods', 'mods/a.jar', 'mods/b.jar', 'server.properties', 'startserver.sh']);
        expect(result.mods).toBe(2);
        expect(s.loader).toBe('neoforge-21.1.77@1.21.1->server.jar');
    });

    it('builds from the manifest: overrides, every allowed mod, blocked ones reported', async function () {
        const s = new FakeServer({ 'server.properties': 1 });
        s.archives.set(`${TEMP_DIR}/pack.zip`, {
            'manifest.json': 1,
            'overrides/config/jei.toml': 4,
            'overrides/kubejs/x.js': 2,
        });
        const result = await installModpack(
            plan({
                mods: [
                    { name: 'JEI', url: url('jei.jar', 7), fileName: 'jei.jar', size: 7 },
                    { name: 'Create', url: url('create.jar', 8), fileName: 'create.jar', size: 8 },
                ],
                blocked: [{ name: 'Optifine', url: null, fileName: 'optifine.jar' }],
                clientOnly: [{ name: 'Sodium', url: null }],
            }),
            s,
            options
        );
        expect(s.paths()).toEqual([
            'config',
            'config/jei.toml',
            'kubejs',
            'kubejs/x.js',
            'mods',
            'mods/create.jar',
            'mods/jei.jar',
            'server.properties',
        ]);
        expect(s.pulls.map((p) => `${p.dir}/${p.filename}`)).toEqual([
            `${TEMP_DIR}/pack.zip`,
            'mods/jei.jar',
            'mods/create.jar',
        ]);
        expect(result.warnings.join(' ')).toMatch(/1 mod\(s\) are not allowed/);
        expect(result.warnings.join(' ')).toMatch(/1 client-only/);
    });

    it('wipes only the pack folders it knows, never the world', async function () {
        const s = new FakeServer({
            'world/level.dat': 1,
            'mods/old.jar': 1,
            'config/old.toml': 1,
            'server.properties': 1,
        });
        await installModpack(plan({ mods: [] }), s, { ...options, wipe: true });
        expect(s.paths()).toEqual(['mods', 'server.properties', 'world', 'world/level.dat']);
    });

    it('does not guess a loader it cannot install', async function () {
        const s = new FakeServer();
        const result = await installModpack(plan({ loader: { type: 'quilt', version: '0.26' } }), s, options);
        expect(s.loader).toBeNull();
        expect(result.warnings.join(' ')).toMatch(/Quilt/);
    });

    it('gives up when a queued download never shows up, instead of polling for half an hour', async function () {
        // Wings accepts the pull, then fails it in the background (a 302, a 403): no file ever lands.
        const s = new FakeServer();
        s.pull = async () => undefined;
        const serverPack = { url: url('server.zip', 100), fileName: 'server.zip', size: 100 };
        await expect(installModpack(plan({ serverPack }), s, options)).rejects.toThrow(/stopped/);
    });
});
