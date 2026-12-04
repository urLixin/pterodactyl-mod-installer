import loadDirectory from '@/api/server/files/loadDirectory';
import decompressFiles from '@/api/server/files/decompressFiles';
import renameFiles from '@/api/server/files/renameFiles';
import deleteFiles from '@/api/server/files/deleteFiles';
import createDirectory from '@/api/server/files/createDirectory';
import pullFile from '@/api/server/mod-installer/pullFile';
import { fetchAndUpload, installWithStarter } from '@/lib/mod-installer/installJar';
import type { FileOps } from '@/lib/mod-installer/modpack';
import type { LoaderType } from '@/api/server/mod-installer/curseforge';

const abs = (dir: string) => '/' + dir.replace(/^\/+/, '');

/** Where each loader's installer (or, for Fabric, the runnable launcher) is published. */
export const loaderUrl = async (type: LoaderType, version: string, mc: string): Promise<string> => {
    switch (type) {
        case 'forge':
            return `https://maven.minecraftforge.net/net/minecraftforge/forge/${mc}-${version}/forge-${mc}-${version}-installer.jar`;
        case 'neoforge':
            return `https://maven.neoforged.net/releases/net/neoforged/neoforge/${version}/neoforge-${version}-installer.jar`;
        case 'fabric': {
            const installers: { version: string; stable: boolean }[] = await (
                await fetch('https://meta.fabricmc.net/v2/versions/installer')
            ).json();
            const installer = (installers.find((i) => i.stable) || installers[0]).version;
            return `https://meta.fabricmc.net/v2/versions/loader/${mc}/${version}/${installer}/server/jar`;
        }
        default:
            throw new Error(`The ${type} loader cannot be installed from the panel.`);
    }
};

/** FileOps backed by the stock Wings file endpoints of one server. */
export default (uuid: string): FileOps => ({
    list: async (dir) =>
        (await loadDirectory(uuid, abs(dir))).map((f) => ({ name: f.name, size: f.size, isFile: f.isFile })),
    pull: (url, dir, filename) => pullFile(uuid, url, { directory: abs(dir), filename, foreground: false }),
    decompress: (dir, file) => decompressFiles(uuid, abs(dir), file),
    rename: (root, moves) => renameFiles(uuid, abs(root), moves),
    remove: (dir, names) => deleteFiles(uuid, abs(dir), names),
    mkdir: (root, name) => createDirectory(uuid, abs(root), name),
    installLoader: async ({ type, version }, mc, jarFile) => {
        const url = await loaderUrl(type, version, mc);
        if (type === 'fabric') {
            // meta.fabricmc.net streams without Content-Length, which Wings refuses to pull.
            await fetchAndUpload(uuid, url, '/', jarFile);
        } else {
            await installWithStarter(uuid, url, url.split('/').pop()!, jarFile);
        }
    },
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
});
