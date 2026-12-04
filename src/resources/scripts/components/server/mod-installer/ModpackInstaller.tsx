import React, { useEffect, useMemo, useState } from 'react';
import classNames from 'classnames';
import { Link } from 'react-router-dom';
import { ServerContext } from '@/state/server';
import useFlash from '@/plugins/useFlash';
import Can from '@/components/elements/Can';
import { Button } from '@/components/elements/button/index';
import { Dialog } from '@/components/elements/dialog';
import { httpErrorToHuman } from '@/api/http';
import {
    getCurseForgeStatus,
    getInstallPlan,
    getModpackFiles,
    InstallPlan,
    Modpack,
    ModpackFile,
    searchModpacks,
} from '@/api/server/mod-installer/curseforge';
import { installModpack, javaFor, javaFromImage, Result } from '@/lib/mod-installer/modpack';
import wingsOps from '@/lib/mod-installer/wingsOps';
import { formatDownloads } from '@/lib/mod-installer/modrinth';
import {
    Check,
    Download,
    ExternalLink,
    Loader2,
    Package,
    Search,
    TriangleAlert,
} from '@/components/server/mod-installer/icons';

const FLASH = 'server:modpacks';
const LOADERS: Record<string, string> = { forge: 'Forge', neoforge: 'NeoForge', fabric: 'Fabric', quilt: 'Quilt' };

const Warning = ({ children }: { children: React.ReactNode }) => (
    <div className={'flex items-start gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3'}>
        <TriangleAlert size={15} className={'mt-0.5 shrink-0 text-amber-400'} />
        <span className={'text-sm text-amber-200'}>{children}</span>
    </div>
);

const NotConfigured = () => (
    <div className={'rounded-2xl border-2 border-dashed border-gray-700 p-6 text-sm text-gray-300'}>
        <p className={'font-bold text-white'}>CurseForge is not set up on this panel yet.</p>
        <p className={'mt-2'}>
            An administrator needs a free API key from console.curseforge.com, then on the panel host:
        </p>
        <pre className={'mt-3 overflow-x-auto rounded-lg bg-gray-900 p-3 text-xs text-gray-200'}>
            {
                // Single quotes: CurseForge keys start with $2a$10$, which double quotes would expand.
                "echo 'CURSEFORGE_API_KEY=your-key' >> /var/www/pterodactyl/.env\ncd /var/www/pterodactyl && php artisan config:clear"
            }
        </pre>
        <p className={'mt-3 text-xs text-gray-400'}>The key stays on the panel; browsers never see it.</p>
    </div>
);

const PackCard = ({ pack, onInstall }: { pack: Modpack; onInstall: (p: Modpack) => void }) => (
    <div
        className={
            'flex gap-3 rounded-2xl border-2 border-gray-700 bg-gray-900 p-4 transition-colors hover:border-gray-600'
        }
    >
        <span className={'flex h-12 w-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-white/10'}>
            {pack.logo ? (
                <img src={pack.logo} alt={''} className={'h-full w-full object-cover'} />
            ) : (
                <Package size={20} className={'text-white'} />
            )}
        </span>
        <div className={'min-w-0 flex-1'}>
            <div className={'flex items-start gap-2'}>
                <p className={'min-w-0 flex-1 truncate text-sm font-bold text-white'}>{pack.name}</p>
                {pack.url && (
                    <a
                        href={pack.url}
                        target={'_blank'}
                        rel={'noreferrer noopener'}
                        title={'View on CurseForge'}
                        className={'shrink-0 text-gray-400 transition-colors hover:text-white'}
                    >
                        <ExternalLink size={13} />
                    </a>
                )}
            </div>
            <p className={'mt-0.5 line-clamp-2 text-xs text-gray-300'}>{pack.summary}</p>
            <div className={'mt-2 flex flex-wrap items-center gap-3 text-[11px] text-gray-400'}>
                <span>{formatDownloads(pack.downloads)} downloads</span>
                {pack.authors[0] && <span className={'truncate'}>by {pack.authors[0]}</span>}
                {pack.gameVersions.slice(0, 3).map((v) => (
                    <span key={v} className={'rounded-md bg-white/10 px-1.5 py-0.5 text-gray-200'}>
                        {v}
                    </span>
                ))}
            </div>
            <Can action={'file.create'}>
                <Button size={Button.Sizes.Small} className={'mt-3'} onClick={() => onInstall(pack)}>
                    <Download size={13} className={'mr-1.5'} />
                    Install
                </Button>
            </Can>
        </div>
    </div>
);

export default () => {
    const uuid = ServerContext.useStoreState((s) => s.server.data!.uuid);
    const id = ServerContext.useStoreState((s) => s.server.data!.id);
    const status = ServerContext.useStoreState((s) => s.status.value);
    const image = ServerContext.useStoreState((s) => s.server.data!.dockerImage);
    const variables = ServerContext.useStoreState((s) => s.server.data!.variables);
    const instance = ServerContext.useStoreState((s) => s.socket.instance);
    const { clearFlashes, clearAndAddHttpError } = useFlash();

    const jarFile = useMemo(() => {
        const v = variables.find((x) => /SERVER_JARFILE/i.test(x.envVariable));
        return v?.serverValue || v?.defaultValue || 'server.jar';
    }, [variables]);

    const [configured, setConfigured] = useState<boolean | null>(null);
    const [query, setQuery] = useState('');
    const [version, setVersion] = useState('');
    const [results, setResults] = useState<Modpack[] | null>(null);
    const [searching, setSearching] = useState(false);

    const [target, setTarget] = useState<Modpack | null>(null);
    const [files, setFiles] = useState<ModpackFile[] | null>(null);
    const [fileId, setFileId] = useState<number | null>(null);
    const [plan, setPlan] = useState<InstallPlan | null>(null);
    const [planError, setPlanError] = useState<string | null>(null);
    const [loadingPlan, setLoadingPlan] = useState(false);
    const [wipe, setWipe] = useState(true);
    const [log, setLog] = useState<string[]>([]);
    const [running, setRunning] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    const runSearch = () => {
        setSearching(true);
        clearFlashes(FLASH);
        searchModpacks(uuid, query, version.trim() || null)
            .then((r) => setResults(r.items))
            .catch((error) => clearAndAddHttpError({ key: FLASH, error }))
            .then(() => setSearching(false));
    };

    useEffect(() => {
        getCurseForgeStatus(uuid)
            .then((ok) => {
                setConfigured(ok);
                if (ok) runSearch();
            })
            .catch((error) => {
                setConfigured(false);
                clearAndAddHttpError({ key: FLASH, error });
            });
    }, [uuid]);

    const open = (pack: Modpack) => {
        setTarget(pack);
        setFiles(null);
        setFileId(null);
        setPlan(null);
        setPlanError(null);
        setLog([]);
        setResult(null);
        getModpackFiles(uuid, pack.id)
            .then((f) => {
                setFiles(f);
                setFileId((f.find((x) => x.release === 'release') || f[0])?.id ?? null);
            })
            .catch((error) => setPlanError(httpErrorToHuman(error)));
    };

    useEffect(() => {
        if (!target || !fileId) return;
        setPlan(null);
        setPlanError(null);
        setLoadingPlan(true);
        getInstallPlan(uuid, target.id, fileId)
            .then(setPlan)
            .catch((error) => setPlanError(httpErrorToHuman(error)))
            .then(() => setLoadingPlan(false));
    }, [target, fileId]);

    const install = () => {
        if (!plan) return;
        setRunning(true);
        setLog([]);
        installModpack(plan, wingsOps(uuid), {
            wipe,
            jarFile,
            log: (line) => setLog((l) => [...l, line]),
        })
            .then(setResult)
            .catch((error) => setLog((l) => [...l, `Failed: ${httpErrorToHuman(error)}`]))
            .then(() => setRunning(false));
    };

    const needJava = javaFor(plan?.minecraft ?? null);
    const haveJava = javaFromImage(image);
    const offline = status === 'offline';

    return (
        <div>
            {configured === null ? (
                <p className={'py-10 text-center text-sm text-gray-400'}>Loading…</p>
            ) : !configured ? (
                <NotConfigured />
            ) : (
                <>
                    <div className={'mb-5 flex flex-wrap gap-2'}>
                        <div className={'relative min-w-[14rem] flex-1'}>
                            <Search size={15} className={'absolute left-3 top-1/2 -translate-y-1/2 text-gray-400'} />
                            <input
                                value={query}
                                onChange={(e) => setQuery(e.target.value)}
                                onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                                placeholder={'Search CurseForge modpacks…'}
                                className={
                                    'w-full rounded-xl border-2 border-gray-700 bg-gray-800 py-2.5 pl-9 pr-3 text-sm text-white placeholder-gray-400 outline-none transition-colors focus:border-blue-500'
                                }
                            />
                        </div>
                        <input
                            value={version}
                            onChange={(e) => setVersion(e.target.value)}
                            onKeyDown={(e) => e.key === 'Enter' && runSearch()}
                            placeholder={'MC version'}
                            className={
                                'w-32 rounded-xl border-2 border-gray-700 bg-gray-800 px-3 py-2.5 text-sm text-white placeholder-gray-400 outline-none focus:border-blue-500'
                            }
                        />
                        <Button onClick={runSearch} disabled={searching}>
                            {searching ? <Loader2 size={14} className={'animate-spin'} /> : 'Search'}
                        </Button>
                    </div>
                    {!results ? (
                        <p className={'py-10 text-center text-sm text-gray-400'}>Loading…</p>
                    ) : results.length === 0 ? (
                        <p className={'py-10 text-center text-sm text-gray-400'}>No modpacks matched that search.</p>
                    ) : (
                        <div className={'grid grid-cols-1 gap-3 lg:grid-cols-2'}>
                            {results.map((p) => (
                                <PackCard key={p.id} pack={p} onInstall={open} />
                            ))}
                        </div>
                    )}
                </>
            )}

            <Dialog open={!!target} onClose={() => !running && setTarget(null)} title={target?.name ?? ''}>
                <div className={'space-y-3'}>
                    {files && files.length > 0 && (
                        <select
                            value={fileId ?? ''}
                            disabled={running || !!result}
                            onChange={(e) => setFileId(Number(e.target.value))}
                            className={
                                'w-full rounded-xl border-2 border-gray-700 bg-gray-800 px-3 py-2.5 text-sm text-white outline-none focus:border-blue-500'
                            }
                        >
                            {files.map((f) => (
                                <option key={f.id} value={f.id}>
                                    {f.name} · {f.gameVersions.join(', ')}
                                    {f.release !== 'release' ? ` · ${f.release}` : ''}
                                    {f.hasServerPack ? ' · server pack' : ''}
                                </option>
                            ))}
                        </select>
                    )}

                    {planError ? (
                        <p className={'py-4 text-center text-sm text-gray-300'}>{planError}</p>
                    ) : loadingPlan || !plan ? (
                        <p className={'py-4 text-center text-sm text-gray-400'}>
                            {files === null ? 'Loading versions…' : 'Reading the pack manifest…'}
                        </p>
                    ) : (
                        <>
                            <div className={'rounded-xl bg-gray-900 p-4 text-sm text-gray-200'}>
                                <p>
                                    <span className={'font-bold text-white'}>
                                        {plan.loader
                                            ? `${LOADERS[plan.loader.type]} ${plan.loader.version}`
                                            : 'Unknown loader'}
                                    </span>
                                    {plan.minecraft ? ` · Minecraft ${plan.minecraft}` : ''}
                                </p>
                                <p className={'mt-1 text-xs text-gray-400'}>
                                    {plan.serverPack
                                        ? `Installs the author's server pack (${plan.serverPack.fileName}).`
                                        : `No server pack published: installs ${plan.mods.length} mods from the manifest plus the pack's configs.`}{' '}
                                    The loader goes in as {jarFile}.
                                </p>
                            </div>

                            {needJava && haveJava && needJava !== haveJava && (
                                <Warning>
                                    This pack needs Java {needJava}; the server uses Java {haveJava}. Change the Docker
                                    image on the{' '}
                                    <Link to={`/server/${id}/startup`} className={'underline'}>
                                        Startup
                                    </Link>{' '}
                                    page.
                                </Warning>
                            )}
                            {plan.blocked.length > 0 && (
                                <Warning>
                                    {plan.blocked.length} mod(s) do not allow downloads by other apps and must be
                                    uploaded to /mods by hand: {plan.blocked.map((b) => b.name).join(', ')}.
                                </Warning>
                            )}
                            {!offline && !result && (
                                <Warning>
                                    Stop the server before installing a modpack.{' '}
                                    <button className={'underline'} onClick={() => instance?.send('set state', 'stop')}>
                                        Stop it now
                                    </button>
                                </Warning>
                            )}

                            {!result && (
                                <label className={'flex items-start gap-2 text-sm text-gray-300'}>
                                    <input
                                        type={'checkbox'}
                                        className={'mt-1'}
                                        checked={wipe}
                                        disabled={running}
                                        onChange={(e) => setWipe(e.target.checked)}
                                    />
                                    <span>
                                        Remove the current mods, config and libraries first (recommended). Worlds are
                                        kept. Make a{' '}
                                        <Link to={`/server/${id}/backups`} className={'underline'}>
                                            backup
                                        </Link>{' '}
                                        first if you want to go back.
                                    </span>
                                </label>
                            )}

                            {log.length > 0 && (
                                <div
                                    className={'max-h-60 overflow-y-auto rounded-xl bg-gray-900 p-3 font-mono text-xs'}
                                >
                                    {log.map((line, i) => (
                                        <p
                                            key={i}
                                            className={classNames(
                                                line.startsWith('Failed') ? 'text-red-400' : 'text-gray-300'
                                            )}
                                        >
                                            {line}
                                        </p>
                                    ))}
                                </div>
                            )}

                            {result && (
                                <div className={'space-y-2'}>
                                    <p className={'flex items-center gap-2 text-sm text-green-400'}>
                                        <Check size={14} /> Installed {target?.name} ({result.mods} mods). Start the
                                        server from the console; the first start takes longer while the loader sets
                                        itself up.
                                    </p>
                                    {result.warnings.map((w) => (
                                        <Warning key={w}>{w}</Warning>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </div>
                <Dialog.Footer>
                    <Button.Text onClick={() => setTarget(null)} disabled={running}>
                        {result ? 'Close' : 'Cancel'}
                    </Button.Text>
                    {!result && (
                        <Can action={'file.create'}>
                            <Button onClick={install} disabled={!plan || running || !offline}>
                                {running ? <Loader2 size={13} className={'mr-1.5 animate-spin'} /> : null}
                                {running ? 'Installing…' : 'Install modpack'}
                            </Button>
                        </Can>
                    )}
                </Dialog.Footer>
            </Dialog>
        </div>
    );
};
