import React, { useState } from 'react';
import classNames from 'classnames';
import ContentInstaller, { InstallerConfig } from '@/components/server/mod-installer/ContentInstaller';
import ModpackInstaller from '@/components/server/mod-installer/ModpackInstaller';
import ServerContentBlock from '@/components/elements/ServerContentBlock';
import { LOADER_LABELS } from '@/lib/mod-installer/detectServer';

const config: InstallerConfig = {
    kind: 'mod',
    title: 'Mods',
    blurb:
        'Fabric, Forge, NeoForge and Quilt mods that run on a server, installed straight to it. ' +
        'Client-only mods are hidden because they do nothing in /mods.',
    directory: '/mods',
    projectTypes: ['mod'],
    serverSideOnly: true,
    loaders: ['fabric', 'neoforge', 'forge', 'quilt'],
    flashKey: 'server:mods',
    wrongLoaderHint: (loader) =>
        `This server runs ${LOADER_LABELS[loader]}, which loads plugins rather than mods, so anything installed here is ignored. ` +
        'Install a modpack from the Modpacks tab, or use the Plugins page instead.',
};

type Source = 'mods' | 'modpacks';

const Switch = ({ value, onChange }: { value: Source; onChange: (s: Source) => void }) => (
    <div className={'mb-5 flex w-max rounded-xl border border-gray-700 bg-gray-900 p-1'}>
        {(
            [
                ['mods', 'Mods · Modrinth'],
                ['modpacks', 'Modpacks · CurseForge'],
            ] as const
        ).map(([key, label]) => (
            <button
                key={key}
                onClick={() => onChange(key)}
                className={classNames(
                    'rounded-lg px-4 py-1.5 text-xs font-bold transition-colors',
                    value === key ? 'bg-blue-600 text-white' : 'text-gray-300 hover:text-white'
                )}
            >
                {label}
            </button>
        ))}
    </div>
);

export default () => {
    const [source, setSource] = useState<Source>('mods');
    const header = <Switch value={source} onChange={setSource} />;

    if (source === 'mods') return <ContentInstaller config={config} header={header} />;

    return (
        <ServerContentBlock title={'Modpacks'} showFlashKey={'server:modpacks'}>
            {header}
            <div className={'mb-5'}>
                <h1 className={'font-header text-2xl font-bold text-white'}>Modpacks</h1>
                <p className={'mt-1 text-sm text-gray-300'}>
                    Install a CurseForge modpack: the author&apos;s server pack when there is one, otherwise every mod
                    from the pack, plus the right loader.
                </p>
            </div>
            <ModpackInstaller />
        </ServerContentBlock>
    );
};
