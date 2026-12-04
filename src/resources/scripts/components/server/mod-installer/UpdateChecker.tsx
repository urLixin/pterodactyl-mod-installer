import React, { useMemo, useState } from 'react';
import { Download, Loader2, RefreshCw, TriangleAlert } from '@/components/server/mod-installer/icons';
import Can from '@/components/elements/Can';
import { Button } from '@/components/elements/button/index';
import useFlash from '@/plugins/useFlash';
import { FileObject } from '@/api/server/files/loadDirectory';
import renameFiles from '@/api/server/files/renameFiles';
import createDirectory from '@/api/server/files/createDirectory';
import { pullAndWait } from '@/lib/mod-installer/installJar';
import { primaryFile } from '@/lib/mod-installer/modrinth';
import { LoaderId } from '@/lib/mod-installer/detectServer';
import {
    checkForUpdates,
    CheckResult,
    loadCachedResult,
    saveCachedResult,
    UpdateInfo,
} from '@/lib/mod-installer/updates';

const BACKUP_DIR = '.gh-backup';

interface Options {
    uuid: string;
    directory: string;
    flashKey: string;
    files: FileObject[] | null;
    loader: LoaderId;
    mcVersion: string;
    /** Called after a jar was replaced so the installed list can reload. */
    onApplied: () => void;
}

/** State behind the installed tab's update checking; the tab label reads `count` from it. */
export const useUpdateChecker = ({ uuid, directory, flashKey, files, loader, mcVersion, onApplied }: Options) => {
    const { clearFlashes, clearAndAddHttpError } = useFlash();
    const [result, setResult] = useState<CheckResult | null>(() => loadCachedResult(uuid, directory));
    const [progress, setProgress] = useState<string | null>(null);
    const [updating, setUpdating] = useState<string | null>(null);

    // A cached result can name jars that were since deleted or already replaced.
    const updates = useMemo(() => {
        const names = new Set((files ?? []).map((f) => f.name));
        return (result?.updates ?? []).filter((u) => names.has(u.file));
    }, [result, files]);

    const check = async () => {
        if (!files) return;
        clearFlashes(flashKey);
        setProgress('Hashing…');
        try {
            setResult(
                await checkForUpdates(uuid, directory, files, loader, mcVersion, (done, total) =>
                    setProgress(`Hashing ${Math.min(done + 1, total)}/${total}…`)
                )
            );
        } catch (error) {
            clearAndAddHttpError({ key: flashKey, error: error as Error });
        } finally {
            setProgress(null);
        }
    };

    const apply = async (update: UpdateInfo) => {
        const file = primaryFile(update.latest);
        if (!file) return;

        setUpdating(update.file);
        clearFlashes(flashKey);
        try {
            // The old jar is moved aside, not deleted, so a bad update can be rolled back by hand.
            await createDirectory(uuid, directory, BACKUP_DIR).catch(() => undefined);
            let backup = `${BACKUP_DIR}/${update.file}`;
            await renameFiles(uuid, directory, [{ from: update.file, to: backup }]).catch(() => {
                // A backup of the same name from an earlier update already exists.
                backup = `${backup}.${Date.now()}`;

                return renameFiles(uuid, directory, [{ from: update.file, to: backup }]);
            });

            // ponytail: required dependencies of the new build are not installed here.
            try {
                await pullAndWait(uuid, file.url, directory, file.filename);
            } catch (error) {
                // Failed download: put the old jar back so the server still has one.
                await renameFiles(uuid, directory, [{ from: backup, to: update.file }]).catch(() => undefined);
                throw error;
            }

            const next = { ...result!, updates: result!.updates.filter((u) => u.file !== update.file) };
            saveCachedResult(uuid, directory, next);
            setResult(next);
            onApplied();
        } catch (error) {
            clearAndAddHttpError({ key: flashKey, error: error as Error });
            onApplied();
        } finally {
            setUpdating(null);
        }
    };

    return {
        updates,
        count: updates.filter((u) => !u.incompatible).length,
        skipped: result?.skipped ?? 0,
        checked: result !== null,
        checkedAt: result?.checkedAt ?? 0,
        progress,
        updating,
        check,
        apply,
    };
};

export type UpdateChecker = ReturnType<typeof useUpdateChecker>;

export const UpdateBar = ({ checker, hint }: { checker: UpdateChecker; hint: string | null }) => (
    <Can action={'file.read-content'}>
        <div className={'flex min-w-0 flex-1 items-center gap-3'}>
            <Button.Text size={Button.Sizes.Small} onClick={checker.check} disabled={!!hint || !!checker.progress}>
                <RefreshCw size={13} className={`mr-1.5${checker.progress ? ' animate-spin' : ''}`} />
                {checker.checked ? 'Check again' : 'Check for updates'}
            </Button.Text>
            <p className={'min-w-0 truncate text-xs text-gray-400'}>
                {hint ??
                    checker.progress ??
                    (checker.checked
                        ? `${checker.count} update${checker.count === 1 ? '' : 's'}, checked ${new Date(
                              checker.checkedAt
                          ).toLocaleString()}${
                              checker.skipped ? `. ${checker.skipped} large or extra jars skipped.` : ''
                          }`
                        : 'Matches your jars against Modrinth by file hash.')}
            </p>
        </div>
    </Can>
);

/** Per-row badge and Update button for one installed jar. */
export const UpdateAction = ({ checker, file }: { checker: UpdateChecker; file: string }) => {
    const update = checker.updates.find((u) => u.file === file);
    if (!update) return null;

    if (update.incompatible) {
        return (
            <span
                title={`${update.latest.version_number} targets ${update.latest.game_versions.slice(-3).join(', ')}`}
                className={
                    'flex shrink-0 items-center gap-1 rounded-md bg-amber-500/10 px-2 py-1 text-xs text-amber-300'
                }
            >
                <TriangleAlert size={12} />
                Not for this version
            </span>
        );
    }

    return (
        <>
            <span className={'shrink-0 rounded-md bg-blue-500/15 px-2 py-1 text-xs font-bold text-blue-300'}>
                Update: {update.latest.version_number}
            </span>
            <Can action={['file.create', 'file.update']}>
                <Button size={Button.Sizes.Small} onClick={() => checker.apply(update)} disabled={!!checker.updating}>
                    {checker.updating === file ? (
                        <Loader2 size={13} className={'mr-1.5 animate-spin'} />
                    ) : (
                        <Download size={13} className={'mr-1.5'} />
                    )}
                    Update
                </Button>
            </Can>
        </>
    );
};
