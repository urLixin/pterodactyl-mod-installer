import axios from 'axios';
import pullFile from '@/api/server/mod-installer/pullFile';
import loadDirectory, { FileObject } from '@/api/server/files/loadDirectory';
import getFileUploadUrl from '@/api/server/files/getFileUploadUrl';
import deleteFiles from '@/api/server/files/deleteFiles';
// Served by the panel from public/ (install.sh copies it), so stock webpack needs no .jar rule.
const starterJar = '/mod-installer/server-starter-0.1.35.jar';

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export interface PullProgress {
    /** Bytes on disk so far, as reported by the directory listing. */
    size: number;
    elapsedMs: number;
}

/**
 * Downloads a remote jar onto the server and waits for it to land.
 *
 * The pull is deliberately queued rather than run in the foreground. The panel
 * proxies foreground pulls through Guzzle with a 15 second timeout
 * (config/pterodactyl.php -> guzzle.timeout), so anything larger than a few
 * tens of megabytes reports "Could not establish a connection to the machine
 * running this server" even though Wings completes the download seconds later.
 * A 60 MB Paper jar takes ~16s and failed on exactly that boundary.
 *
 * Instead we fire the pull, return immediately, then watch the directory until
 * the file appears and stops growing.
 */
export const pullAndWait = async (
    uuid: string,
    url: string,
    directory: string,
    filename: string,
    options: { timeoutMs?: number; onProgress?: (p: PullProgress) => void } = {}
): Promise<FileObject> => {
    const timeoutMs = options.timeoutMs ?? 5 * 60 * 1000;

    // Remember the current file so a replacement can be told apart from the
    // file that was already there.
    let previous: FileObject | undefined;
    try {
        previous = (await loadDirectory(uuid, directory)).find((f) => f.name === filename);
    } catch {
        // Directory may not exist yet; that is fine.
    }
    const previousModified = previous?.modifiedAt?.getTime() ?? 0;

    await pullFile(uuid, url, { directory, filename, foreground: false });

    const started = Date.now();
    let lastSize = -1;
    let stableChecks = 0;

    while (Date.now() - started < timeoutMs) {
        await sleep(2000);

        let files: FileObject[];
        try {
            files = await loadDirectory(uuid, directory);
        } catch {
            continue;
        }

        const file = files.find((f) => f.name === filename);
        if (!file) continue;

        // Ignore the pre-existing file until Wings has actually replaced it.
        const modified = file.modifiedAt?.getTime() ?? 0;
        if (previous && modified <= previousModified) continue;

        options.onProgress?.({ size: file.size, elapsedMs: Date.now() - started });

        if (file.size > 0 && file.size === lastSize) {
            stableChecks += 1;
            // Two identical readings means the write has finished.
            if (stableChecks >= 2) return file;
        } else {
            stableChecks = 0;
            lastSize = file.size;
        }
    }

    throw new Error(
        'Timed out waiting for the download to finish. It may still be running — check the file manager in a moment.'
    );
};

/**
 * Downloads a jar in the browser and uploads it, for hosts Wings cannot pull.
 *
 * Wings' downloader rejects any response without a Content-Length
 * ("downloader: request is missing ContentLength"). The pull is queued, so that
 * error never reaches the panel and pullAndWait just times out after five
 * minutes. meta.fabricmc.net always streams its launcher jar chunked, so every
 * Fabric install hit this. The launcher is ~180 KB and the host sends CORS `*`,
 * so the browser fetches it and posts it through the same signed upload URL the
 * file manager uses. Returns the uploaded size in bytes.
 */
export const fetchAndUpload = async (
    uuid: string,
    url: string,
    directory: string,
    filename: string
): Promise<number> => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Downloading the jar failed (${res.status}).`);

    const blob = await res.blob();
    if (blob.size === 0) throw new Error('The downloaded jar was empty.');

    const target = await getFileUploadUrl(uuid);
    await axios.post(
        target,
        { files: new File([blob], filename) },
        { headers: { 'Content-Type': 'multipart/form-data' }, params: { directory } }
    );

    return blob.size;
};

/**
 * Installs a Forge or NeoForge installer jar behind NeoForged's ServerStarterJar.
 *
 * Both loaders ship an installer that must run once and then leave a run.sh,
 * which the panel cannot do itself. ServerStarterJar (LGPL-2.1, bundled from
 * its GitHub release because Wings refuses GitHub's redirect) is saved as the
 * egg's jar: on the next start it runs the first *-installer.jar it finds when
 * there is no run.sh, then boots the server in-process. Stale run scripts and
 * other installers are removed so the new installer is the one it picks up;
 * that happens only after the download landed, so a failed pull leaves the
 * current install untouched. Returns the installer size in bytes.
 */
export const installWithStarter = async (
    uuid: string,
    installerUrl: string,
    installerName: string,
    jarFile: string,
    onProgress?: (p: PullProgress) => void
): Promise<number> => {
    const installer = await pullAndWait(uuid, installerUrl, '/', installerName, { onProgress });

    const stale = (await loadDirectory(uuid, '/'))
        .filter((f) => f.isFile && f.name !== installerName)
        .filter((f) => ['run.sh', 'run.bat'].includes(f.name) || /-installer\.jar$/.test(f.name))
        .map((f) => f.name);
    if (stale.length) await deleteFiles(uuid, '/', stale);

    await fetchAndUpload(uuid, starterJar, '/', jarFile);
    return installer.size;
};

export default pullAndWait;
