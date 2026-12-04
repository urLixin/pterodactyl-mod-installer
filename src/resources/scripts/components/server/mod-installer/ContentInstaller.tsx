import React, { useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import {
    Check,
    ChevronDown,
    Download,
    ExternalLink,
    Loader2,
    Package,
    Power,
    PowerOff,
    RefreshCw,
    Search,
    Sparkles,
    Trash2,
    TriangleAlert,
} from '@/components/server/mod-installer/icons';
import ServerContentBlock from '@/components/elements/ServerContentBlock';
import { ServerContext } from '@/state/server';
import useFlash from '@/plugins/useFlash';
import Can from '@/components/elements/Can';
import { Button } from '@/components/elements/button/index';
import { Dialog } from '@/components/elements/dialog';
import loadDirectory, { FileObject } from '@/api/server/files/loadDirectory';
import deleteFiles from '@/api/server/files/deleteFiles';
import renameFiles from '@/api/server/files/renameFiles';
import { pullAndWait } from '@/lib/mod-installer/installJar';
import {
    searchProjects,
    getProjectVersions,
    pickBestVersion,
    resolveRequiredDependencies,
    primaryFile,
    formatDownloads,
    ModrinthProject,
    ModrinthVersion,
    ResolvedDependency,
    VersionChoice,
} from '@/lib/mod-installer/modrinth';
import { LoaderId, LOADER_LABELS } from '@/lib/mod-installer/detectServer';
import useServerDetection from '@/lib/mod-installer/useServerDetection';
import { bytesToString } from '@/lib/formatters';
import {
    UpdateAction,
    UpdateBar,
    useUpdateChecker,
    UpdateChecker,
} from '@/components/server/mod-installer/UpdateChecker';

export interface InstallerConfig {
    /** Modrinth's URL segment for this content type, used for the outbound link. */
    kind: 'plugin' | 'mod';
    title: string;
    blurb: string;
    /** Server directory the jars are dropped into. */
    directory: string;
    /** Modrinth project types to search. */
    projectTypes: string[];
    /** Hide anything that does nothing when installed on a server. */
    serverSideOnly?: boolean;
    /** Loaders offered in the picker; the first is the fallback default. */
    loaders: LoaderId[];
    flashKey: string;
    /** Shown when the detected loader cannot use this kind of content at all. */
    wrongLoaderHint: (loader: LoaderId) => string;
}

interface Plan {
    project: ModrinthProject;
    choice: VersionChoice;
    dependencies: ResolvedDependency[];
    /** Every build for the project, for the manual override list. */
    all: ModrinthVersion[];
}

export const InstalledRow = ({
    file,
    directory,
    flashKey,
    onChanged,
    checker,
}: {
    file: FileObject;
    directory: string;
    flashKey: string;
    onChanged: () => void;
    checker?: UpdateChecker;
}) => {
    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const { clearAndAddHttpError } = useFlash();
    const [busy, setBusy] = useState(false);
    const [confirmDelete, setConfirmDelete] = useState(false);

    const disabled = file.name.endsWith('.disabled');
    const display = file.name.replace(/\.disabled$/, '');

    const toggle = async () => {
        setBusy(true);
        try {
            const to = disabled ? display : `${file.name}.disabled`;
            await renameFiles(uuid, directory, [{ from: file.name, to }]);
            onChanged();
        } catch (error) {
            clearAndAddHttpError({ key: flashKey, error: error as Error });
        } finally {
            setBusy(false);
        }
    };

    const remove = async () => {
        setBusy(true);
        try {
            await deleteFiles(uuid, directory, [file.name]);
            setConfirmDelete(false);
            onChanged();
        } catch (error) {
            clearAndAddHttpError({ key: flashKey, error: error as Error });
        } finally {
            setBusy(false);
        }
    };

    return (
        <div
            className={classNames(
                'flex items-center gap-3 rounded-2xl border-2 border-gray-700 bg-gray-900 p-4 transition-colors',
                disabled ? 'opacity-60' : 'hover:border-gray-600'
            )}
        >
            <Dialog.Confirm
                open={confirmDelete}
                onClose={() => setConfirmDelete(false)}
                title={'Delete file'}
                confirm={'Delete'}
                onConfirmed={remove}
            >
                {display} will be permanently removed from the server. Restart the server for the change to take effect.
            </Dialog.Confirm>

            <span className={'flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10'}>
                <Package size={17} className={'text-white'} />
            </span>

            <div className={'min-w-0 flex-1'}>
                <p className={'truncate text-sm font-bold text-white'}>{display}</p>
                <p className={'text-xs text-gray-400'}>
                    {bytesToString(file.size)}
                    {disabled && <span className={'ml-2 text-amber-400'}>Disabled</span>}
                </p>
            </div>

            {checker && <UpdateAction checker={checker} file={file.name} />}

            <Can action={'file.update'}>
                <button
                    onClick={toggle}
                    disabled={busy}
                    title={disabled ? 'Enable' : 'Disable'}
                    className={
                        'rounded-lg p-2 text-gray-300 transition-colors hover:bg-gray-800 hover:text-white disabled:opacity-50'
                    }
                >
                    {disabled ? <PowerOff size={16} /> : <Power size={16} />}
                </button>
            </Can>
            <Can action={'file.delete'}>
                <button
                    onClick={() => setConfirmDelete(true)}
                    disabled={busy}
                    title={'Delete'}
                    className={
                        'rounded-lg p-2 text-gray-300 transition-colors hover:bg-gray-800 hover:text-red-400 disabled:opacity-50'
                    }
                >
                    <Trash2 size={16} />
                </button>
            </Can>
        </div>
    );
};

const BrowseCard = ({
    project,
    kind,
    onInstall,
}: {
    project: ModrinthProject;
    kind: InstallerConfig['kind'];
    onInstall: (p: ModrinthProject) => void;
}) => (
    <div
        className={
            'flex gap-3 rounded-2xl border-2 border-gray-700 bg-gray-900 p-4 transition-colors hover:border-gray-600'
        }
    >
        <span className={'flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10'}>
            {project.icon_url ? (
                <img src={project.icon_url} alt={''} className={'h-full w-full object-cover'} />
            ) : (
                <Package size={20} className={'text-white'} />
            )}
        </span>

        <div className={'min-w-0 flex-1'}>
            <div className={'flex items-start gap-2'}>
                <p className={'min-w-0 flex-1 truncate text-sm font-bold text-white'}>{project.title}</p>
                <a
                    href={`https://modrinth.com/${project.project_type ?? kind}/${project.slug}`}
                    target={'_blank'}
                    rel={'noreferrer noopener'}
                    title={'View on Modrinth'}
                    className={'shrink-0 text-gray-400 transition-colors hover:text-white'}
                >
                    <ExternalLink size={13} />
                </a>
            </div>
            <p className={'mt-0.5 line-clamp-2 text-xs text-gray-300'}>{project.description}</p>
            <div className={'mt-2 flex items-center gap-3 text-[11px] text-gray-400'}>
                <span>{formatDownloads(project.downloads)} downloads</span>
                {project.author && <span className={'truncate'}>by {project.author}</span>}
                {project.client_side === 'required' && (
                    <span className={'shrink-0 rounded-md bg-amber-500/15 px-1.5 py-0.5 text-amber-300'}>
                        players need it too
                    </span>
                )}
            </div>
            <Can action={'file.create'}>
                <Button size={Button.Sizes.Small} className={'mt-3'} onClick={() => onInstall(project)}>
                    <Download size={13} className={'mr-1.5'} />
                    Install
                </Button>
            </Can>
        </div>
    </div>
);

export default ({ config, header }: { config: InstallerConfig; header?: React.ReactNode }) => {
    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const { clearFlashes, clearAndAddHttpError } = useFlash();
    const { detection, loading: detecting, refresh: redetect } = useServerDetection();

    const [tab, setTab] = useState<'browse' | 'installed'>('browse');
    const [query, setQuery] = useState('');
    const [manual, setManual] = useState(false);
    const [loader, setLoader] = useState<LoaderId>(config.loaders[0]);
    const [gameVersion, setGameVersion] = useState('');

    const [results, setResults] = useState<ModrinthProject[] | null>(null);
    const [searching, setSearching] = useState(false);

    const [installed, setInstalled] = useState<FileObject[] | null>(null);
    const [loadingInstalled, setLoadingInstalled] = useState(false);

    const [target, setTarget] = useState<ModrinthProject | null>(null);
    const [plan, setPlan] = useState<Plan | null>(null);
    const [planError, setPlanError] = useState<string | null>(null);
    const [showAll, setShowAll] = useState(false);
    const [installing, setInstalling] = useState<string | null>(null);

    /** The detected loader only drives this page when it can use this content. */
    const usable = detection.loader !== null && config.loaders.includes(detection.loader);

    useEffect(() => {
        if (detecting || manual) return;
        if (usable && detection.loader) setLoader(detection.loader);
        if (detection.mcVersion) setGameVersion(detection.mcVersion);
    }, [detecting, manual, usable, detection.loader, detection.mcVersion]);

    const runSearch = async (overrides: { loader?: LoaderId; gameVersion?: string } = {}) => {
        setSearching(true);
        clearFlashes(config.flashKey);
        try {
            const data = await searchProjects({
                query,
                projectTypes: config.projectTypes,
                serverSideOnly: config.serverSideOnly,
                loader: overrides.loader ?? loader,
                gameVersion: (overrides.gameVersion ?? gameVersion) || undefined,
            });
            setResults(data.hits);
        } catch (error) {
            clearAndAddHttpError({ key: config.flashKey, error: error as Error });
            setResults([]);
        } finally {
            setSearching(false);
        }
    };

    const loadInstalled = async () => {
        setLoadingInstalled(true);
        try {
            const files = await loadDirectory(uuid, config.directory);
            setInstalled(files.filter((f) => f.isFile && /\.jar(\.disabled)?$/.test(f.name)));
        } catch (error) {
            // A server with no directory yet is not an error worth shouting about.
            setInstalled([]);
        } finally {
            setLoadingInstalled(false);
        }
    };

    useEffect(() => {
        loadInstalled();
    }, []);

    const checker = useUpdateChecker({
        uuid,
        directory: config.directory,
        flashKey: config.flashKey,
        files: installed,
        loader,
        mcVersion: gameVersion,
        onApplied: loadInstalled,
    });
    const checkHint = detecting
        ? 'Detecting server…'
        : !gameVersion
        ? 'Minecraft version unknown. Pick one with Override on the Browse tab first.'
        : !installed
        ? 'Loading…'
        : null;

    // Wait for detection before the first search so the results are filtered to
    // the server's own loader instead of flashing a list for the default one.
    useEffect(() => {
        if (detecting) return;
        runSearch();
    }, [detecting, loader, gameVersion]);

    const installedNames = useMemo(
        () => new Set((installed ?? []).map((f) => f.name.replace(/\.disabled$/, '').toLowerCase())),
        [installed]
    );

    /** Builds the install plan: best build for this server, plus what it needs. */
    const openInstall = async (project: ModrinthProject) => {
        setTarget(project);
        setPlan(null);
        setPlanError(null);
        setShowAll(false);

        try {
            const all = await getProjectVersions(project.slug, loader);
            const choice = pickBestVersion(all, { gameVersion, loader });

            if (!choice) {
                setPlanError(
                    `${project.title} has no ${LOADER_LABELS[loader]} build. Try a different loader, or check the project page.`
                );
                return;
            }

            const dependencies = await resolveRequiredDependencies(choice.version, { gameVersion, loader });
            setPlan({ project, choice, dependencies, all });
        } catch (error) {
            clearAndAddHttpError({ key: config.flashKey, error: error as Error });
            setPlanError('Could not load the version list for this project.');
        }
    };

    /** Re-plans around a build the user picked by hand. */
    const chooseVersion = async (version: ModrinthVersion) => {
        if (!plan) return;

        setPlan({
            ...plan,
            choice: { version, quality: 'exact', reason: 'Chosen by you.' },
            dependencies: [],
        });
        setShowAll(false);

        try {
            const dependencies = await resolveRequiredDependencies(version, { gameVersion, loader });
            setPlan((current) =>
                current && current.choice.version.id === version.id ? { ...current, dependencies } : current
            );
        } catch {
            // Leaving dependencies empty simply installs the one file.
        }
    };

    const install = async () => {
        if (!plan) return;

        const file = primaryFile(plan.choice.version);
        if (!file) return;

        // Dependencies first: a mod that boots before its library is a crash on
        // the next restart, and the restart is the user's next action.
        const queue = [
            ...plan.dependencies
                .filter((d) => !installedNames.has(d.file.filename.toLowerCase()))
                .map((d) => ({ label: d.project.title, url: d.file.url, filename: d.file.filename })),
            { label: plan.project.title, url: file.url, filename: file.filename },
        ];

        clearFlashes(config.flashKey);
        try {
            for (const item of queue) {
                setInstalling(item.label);
                await pullAndWait(uuid, item.url, config.directory, item.filename);
            }
            setTarget(null);
            setPlan(null);
            await loadInstalled();
            setTab('installed');
        } catch (error) {
            clearAndAddHttpError({ key: config.flashKey, error: error as Error });
        } finally {
            setInstalling(null);
        }
    };

    const detectionLine = detecting
        ? 'Checking what this server runs…'
        : detection.loader || detection.mcVersion
        ? [
              detection.loader ? LOADER_LABELS[detection.loader] : 'Unknown software',
              detection.mcVersion ? `Minecraft ${detection.mcVersion}` : 'unknown version',
          ].join(' · ')
        : 'Could not work out what this server runs.';

    const detectionSource = [
        detection.loaderSource ? `software from ${detection.loaderSource}` : null,
        detection.versionSource ? `version from ${detection.versionSource}` : null,
    ]
        .filter(Boolean)
        .join(', ');

    return (
        <ServerContentBlock title={config.title} showFlashKey={config.flashKey}>
            {header}
            <div className={'mb-5 flex flex-wrap items-end justify-between gap-4'}>
                <div>
                    <h1 className={'font-header text-2xl font-bold text-white'}>{config.title}</h1>
                    <p className={'mt-1 text-sm text-gray-300'}>{config.blurb}</p>
                </div>
                <div className={'flex rounded-xl border border-gray-700 bg-gray-900 p-1'}>
                    {(['browse', 'installed'] as const).map((t) => (
                        <button
                            key={t}
                            onClick={() => setTab(t)}
                            className={classNames(
                                'rounded-lg px-4 py-1.5 text-xs font-bold capitalize transition-colors',
                                tab === t ? 'bg-blue-600 text-white' : 'text-gray-300 hover:text-white'
                            )}
                        >
                            {t}
                            {t === 'installed' && installed ? ` (${installed.length})` : ''}
                            {t === 'installed' && checker.count > 0 ? ` (${checker.count} updates)` : ''}
                        </button>
                    ))}
                </div>
            </div>

            {/* What the panel thinks this server is, and how it knows. */}
            <div
                className={
                    'mb-4 flex flex-wrap items-center gap-3 rounded-2xl border-2 border-gray-700 bg-gray-900 p-4'
                }
            >
                <span className={'flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-600/15'}>
                    {detecting ? (
                        <Loader2 size={16} className={'animate-spin text-blue-300'} />
                    ) : (
                        <Sparkles size={16} className={'text-blue-300'} />
                    )}
                </span>
                <div className={'min-w-0 flex-1'}>
                    <p className={'text-sm font-bold text-white'}>{detectionLine}</p>
                    <p className={'text-xs text-gray-400'}>
                        {detecting
                            ? 'Reading the server files.'
                            : detectionSource
                            ? `Detected from ${detectionSource}. Searches and versions are matched to it automatically.`
                            : 'Pick the loader and Minecraft version by hand below.'}
                    </p>
                </div>
                <div className={'flex gap-2'}>
                    <Button.Text size={Button.Sizes.Small} onClick={redetect} disabled={detecting}>
                        <RefreshCw size={13} className={classNames('mr-1.5', detecting && 'animate-spin')} />
                        Re-detect
                    </Button.Text>
                    <Button.Text size={Button.Sizes.Small} onClick={() => setManual((m) => !m)}>
                        {manual ? 'Use detected' : 'Override'}
                    </Button.Text>
                </div>
            </div>

            {!detecting && detection.loader && !usable && (
                <div
                    className={
                        'mb-4 flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3'
                    }
                >
                    <TriangleAlert size={15} className={'mt-0.5 shrink-0 text-amber-400'} />
                    <span className={'text-sm text-amber-200'}>{config.wrongLoaderHint(detection.loader)}</span>
                </div>
            )}

            {tab === 'browse' ? (
                <>
                    <div className={'mb-5 flex flex-wrap gap-2'}>
                        <div className={'relative min-w-[14rem] flex-1'}>
                            <Search size={15} className={'absolute left-3 top-1/2 -translate-y-1/2 text-gray-400'} />
                            <input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                                placeholder={`Search ${config.kind === 'mod' ? 'mods' : 'plugins'}…`}
                                className={
                                    'w-full rounded-xl border-2 border-gray-700 bg-gray-800 py-2.5 pl-9 pr-3 text-sm text-white placeholder-gray-400 outline-none transition-colors focus:border-blue-500'
                                }
                            />
                        </div>
                        <select
                            value={loader}
                            disabled={!manual}
                            onChange={(e) => setLoader(e.target.value as LoaderId)}
                            className={
                                'rounded-xl border-2 border-gray-700 bg-gray-800 px-3 py-2.5 text-sm text-white outline-none focus:border-blue-500 disabled:opacity-60'
                            }
                        >
                            {config.loaders.map((l) => (
                                <option key={l} value={l}>
                                    {LOADER_LABELS[l]}
                                </option>
                            ))}
                        </select>
                        <input
                            value={gameVersion}
                            disabled={!manual}
                            onChange={(e) => setGameVersion(e.target.value)}
                            placeholder={'MC version'}
                            className={
                                'w-32 rounded-xl border-2 border-gray-700 bg-gray-800 px-3 py-2.5 text-sm text-white placeholder-gray-400 outline-none focus:border-blue-500 disabled:opacity-60'
                            }
                        />
                        <Button onClick={() => runSearch()} disabled={searching}>
                            {searching ? <Loader2 size={14} className={'animate-spin'} /> : 'Search'}
                        </Button>
                    </div>

                    {!results ? (
                        <p className={'py-10 text-center text-sm text-gray-400'}>Loading…</p>
                    ) : results.length === 0 ? (
                        <p className={'py-10 text-center text-sm text-gray-400'}>
                            Nothing matched that search for {LOADER_LABELS[loader]}
                            {gameVersion ? ` on ${gameVersion}` : ''}.
                        </p>
                    ) : (
                        <div className={'grid grid-cols-1 gap-3 lg:grid-cols-2'}>
                            {results.map((p) => (
                                <BrowseCard key={p.project_id} project={p} kind={config.kind} onInstall={openInstall} />
                            ))}
                        </div>
                    )}
                </>
            ) : (
                <>
                    <div className={'mb-4 flex items-center justify-between gap-3'}>
                        <UpdateBar checker={checker} hint={checkHint} />
                        <Button.Text size={Button.Sizes.Small} onClick={loadInstalled} disabled={loadingInstalled}>
                            <RefreshCw size={13} className={classNames('mr-1.5', loadingInstalled && 'animate-spin')} />
                            Refresh
                        </Button.Text>
                    </div>
                    {!installed ? (
                        <p className={'py-10 text-center text-sm text-gray-400'}>Loading…</p>
                    ) : installed.length === 0 ? (
                        <div className={'rounded-2xl border-2 border-dashed border-gray-700 py-14 text-center'}>
                            <Package size={22} className={'mx-auto mb-3 text-gray-500'} />
                            <p className={'text-sm font-semibold text-gray-200'}>
                                Nothing installed in {config.directory}
                            </p>
                            <p className={'mt-1 text-sm text-gray-400'}>Anything you install from Browse lands here.</p>
                        </div>
                    ) : (
                        <div className={'space-y-3'}>
                            {installed.map((f) => (
                                <InstalledRow
                                    key={f.key}
                                    file={f}
                                    directory={config.directory}
                                    flashKey={config.flashKey}
                                    onChanged={loadInstalled}
                                    checker={checker}
                                />
                            ))}
                        </div>
                    )}
                </>
            )}

            <Dialog
                open={!!target}
                onClose={() => {
                    if (!installing) setTarget(null);
                }}
                title={target?.title ?? ''}
            >
                {planError ? (
                    <p className={'py-6 text-center text-sm text-gray-300'}>{planError}</p>
                ) : !plan ? (
                    <p className={'py-6 text-center text-sm text-gray-400'}>Working out the best version…</p>
                ) : (
                    <div className={'space-y-3'}>
                        <div
                            className={classNames(
                                'rounded-xl border p-3',
                                plan.choice.quality === 'exact'
                                    ? 'border-green-500/30 bg-green-500/10'
                                    : 'border-amber-500/30 bg-amber-500/10'
                            )}
                        >
                            <div className={'flex items-center gap-2'}>
                                {plan.choice.quality === 'exact' ? (
                                    <Check size={14} className={'shrink-0 text-green-400'} />
                                ) : (
                                    <TriangleAlert size={14} className={'shrink-0 text-amber-400'} />
                                )}
                                <p className={'text-sm font-bold text-white'}>{plan.choice.version.version_number}</p>
                                <span className={'text-[11px] uppercase tracking-wider text-gray-300'}>
                                    {plan.choice.version.version_type}
                                </span>
                            </div>
                            <p
                                className={classNames(
                                    'mt-1 text-xs',
                                    plan.choice.quality === 'exact' ? 'text-green-200' : 'text-amber-200'
                                )}
                            >
                                {plan.choice.reason}
                            </p>
                        </div>

                        {plan.project.client_side === 'required' && (
                            <div
                                className={
                                    'flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3'
                                }
                            >
                                <TriangleAlert size={14} className={'mt-0.5 shrink-0 text-amber-400'} />
                                <span className={'text-xs text-amber-200'}>
                                    {plan.project.title} also runs on the client. Players without it installed will be
                                    kicked or see the mod&apos;s content missing.
                                </span>
                            </div>
                        )}

                        {plan.dependencies.length > 0 && (
                            <div className={'rounded-xl border border-gray-700 bg-gray-800/60 p-3'}>
                                <p className={'text-[11px] font-bold uppercase tracking-wider text-gray-400'}>
                                    Installed alongside it
                                </p>
                                <ul className={'mt-2 space-y-1'}>
                                    {plan.dependencies.map((d) => (
                                        <li
                                            key={d.version.id}
                                            className={'flex items-center gap-2 text-sm text-gray-200'}
                                        >
                                            <Package size={13} className={'shrink-0 text-gray-400'} />
                                            <span className={'truncate'}>
                                                {d.project.title} {d.version.version_number}
                                            </span>
                                            {installedNames.has(d.file.filename.toLowerCase()) && (
                                                <span className={'shrink-0 text-[11px] text-gray-400'}>
                                                    already installed
                                                </span>
                                            )}
                                        </li>
                                    ))}
                                </ul>
                                <p className={'mt-2 text-xs text-gray-400'}>
                                    Required by {plan.project.title}; it will not load without them.
                                </p>
                            </div>
                        )}

                        <button
                            onClick={() => setShowAll((s) => !s)}
                            className={'flex items-center gap-1.5 text-xs font-semibold text-gray-300 hover:text-white'}
                        >
                            <ChevronDown
                                size={13}
                                className={classNames('transition-transform', showAll && 'rotate-180')}
                            />
                            {showAll ? 'Hide other versions' : `Other versions (${plan.all.length})`}
                        </button>

                        {showAll && (
                            <div className={'max-h-60 space-y-2 overflow-y-auto'}>
                                {plan.all.slice(0, 40).map((v) => (
                                    <div
                                        key={v.id}
                                        className={
                                            'flex items-center gap-3 rounded-xl border border-gray-700 bg-gray-800/60 p-3'
                                        }
                                    >
                                        <div className={'min-w-0 flex-1'}>
                                            <p className={'truncate text-sm font-semibold text-white'}>
                                                {v.version_number}
                                            </p>
                                            <p className={'truncate text-[11px] text-gray-400'}>
                                                {v.game_versions.slice(0, 4).join(', ')}
                                                {v.game_versions.length > 4 ? '…' : ''} · {v.version_type}
                                            </p>
                                        </div>
                                        <Button.Text
                                            size={Button.Sizes.Small}
                                            disabled={!!installing}
                                            onClick={() => chooseVersion(v)}
                                        >
                                            {v.id === plan.choice.version.id ? 'Selected' : 'Use this'}
                                        </Button.Text>
                                    </div>
                                ))}
                            </div>
                        )}

                        <div className={'flex items-center justify-between gap-3 pt-1'}>
                            <p className={'text-xs text-gray-400'}>
                                Downloaded straight to {config.directory}. Restart the server to load it.
                            </p>
                            <Can action={'file.create'}>
                                <Button disabled={!!installing} onClick={install}>
                                    {installing ? (
                                        <>
                                            <Loader2 size={13} className={'mr-1.5 animate-spin'} />
                                            {installing}
                                        </>
                                    ) : (
                                        <>
                                            <Download size={13} className={'mr-1.5'} />
                                            Install
                                        </>
                                    )}
                                </Button>
                            </Can>
                        </div>
                    </div>
                )}
            </Dialog>
        </ServerContentBlock>
    );
};
