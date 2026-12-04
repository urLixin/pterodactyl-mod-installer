import React from 'react';
import ContentInstaller, { InstallerConfig } from '@/components/server/mod-installer/ContentInstaller';
import { LOADER_LABELS } from '@/lib/mod-installer/detectServer';

const config: InstallerConfig = {
    kind: 'plugin',
    title: 'Plugins',
    blurb: 'Browse Modrinth and install straight to the server. Restart for changes to take effect.',
    directory: '/plugins',
    projectTypes: ['plugin'],
    loaders: ['paper', 'purpur', 'spigot', 'bukkit', 'folia', 'velocity', 'waterfall', 'bungeecord'],
    flashKey: 'server:plugins',
    wrongLoaderHint: (loader) =>
        `This server runs ${LOADER_LABELS[loader]}, which loads mods rather than Bukkit plugins, so anything installed here is ignored. ` +
        'Use the Mods page instead.',
};

export default () => <ContentInstaller config={config} />;
