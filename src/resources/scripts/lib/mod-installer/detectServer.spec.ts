import {
    detectFromInvocation,
    detectFromRoot,
    mcFromNeoforge,
    mcVersionFromJar,
    parseMcVersion,
    supportsMods,
    supportsPlugins,
    versionFamily,
} from '@/lib/mod-installer/detectServer';
import { FileObject } from '@/api/server/files/loadDirectory';

const file = (name: string, isFile = true): FileObject =>
    ({ key: `${isFile ? 'file' : 'dir'}_${name}`, name, isFile, size: 0 } as FileObject);

describe('@/lib/mod-installer/detectServer.ts', function () {
    describe('parseMcVersion()', function () {
        it.each([
            ['Starting minecraft server version 1.8.9', '1.8.9'],
            ['1.21.4', '1.21.4'],
            ['26.3-pre-2', '26.3'],
            ['server.jar', null],
            ['', null],
        ])('reads %s as %s', (input, expected) => {
            expect(parseMcVersion(input)).toBe(expected);
        });
    });

    describe('mcVersionFromJar()', function () {
        it.each([
            ['paper-1.21.4-100.jar', '1.21.4'],
            ['purpur-1.20.4-2100.jar', '1.20.4'],
            ['folia-1.21.1-25.jar', '1.21.1'],
            // Three dotted numbers, only the first is the game version.
            ['fabric-server-mc.26.2-loader.0.19.5-launcher.1.1.2.jar', '26.2'],
            // Installers the Version page leaves next to ServerStarterJar.
            ['neoforge-21.1.255-installer.jar', '1.21.1'],
            ['neoforge-26.3.0.51-beta-installer.jar', '26.3'],
            ['forge-1.21.1-52.1.16-installer.jar', '1.21.1'],
            ['quilt-server-launch.jar', null],
            ['server.jar', null],
        ])('reads %s as %s', (input, expected) => {
            expect(mcVersionFromJar(input)).toBe(expected);
        });
    });

    describe('versionFamily()', function () {
        it('drops the patch component only', () => {
            expect(versionFamily('1.21.4')).toBe('1.21');
            expect(versionFamily('1.21')).toBe('1.21');
            expect(versionFamily('26.1.2')).toBe('26.1');
        });
    });

    describe('mcFromNeoforge()', function () {
        it.each([
            ['21.1.65', '1.21.1'],
            ['21.0.167', '1.21'],
            ['20.4.237', '1.20.4'],
            ['26.2.0.75', '26.2'],
            ['26.1.2.103', '26.1.2'],
            ['nonsense', null],
        ])('maps neoforge %s to %s', (input, expected) => {
            expect(mcFromNeoforge(input)).toBe(expected);
        });
    });

    describe('detectFromInvocation()', function () {
        it('reads Forge out of its args file path', () => {
            const result = detectFromInvocation(
                'java -Xms128M -jar @user_jvm_args.txt @libraries/net/minecraftforge/forge/1.20.1-47.2.20/unix_args.txt'
            );
            expect(result).toMatchObject({ loader: 'forge', mcVersion: '1.20.1' });
        });

        it('reads NeoForge and converts its version scheme', () => {
            const result = detectFromInvocation('java @libraries/net/neoforged/neoforge/21.1.65/unix_args.txt nogui');
            expect(result).toMatchObject({ loader: 'neoforge', mcVersion: '1.21.1' });
        });

        it('reads the loader and version out of a jar name', () => {
            const result = detectFromInvocation(
                'java -jar fabric-server-mc.26.2-loader.0.19.5-launcher.1.1.2.jar nogui'
            );
            expect(result).toMatchObject({ loader: 'fabric', mcVersion: '26.2' });
        });

        it('says nothing when the jar name says nothing', () => {
            expect(detectFromInvocation('java -Xms128M -jar server.jar nogui')).toBeNull();
            expect(detectFromInvocation('')).toBeNull();
        });
    });

    describe('detectFromRoot()', function () {
        it('reads Paper from the jar left in the root', () => {
            expect(detectFromRoot([file('paper-1.21.4-100.jar'), file('plugins', false)])[0]).toMatchObject({
                loader: 'paper',
                mcVersion: '1.21.4',
            });
        });

        it('falls back to the launcher directory when the jar was renamed', () => {
            const signals = detectFromRoot([file('server.jar'), file('.fabric', false), file('mods', false)]);
            expect(signals).toHaveLength(1);
            expect(signals[0]).toMatchObject({ loader: 'fabric' });
            expect(signals[0].mcVersion).toBeUndefined();
        });

        it('ignores directories that only look like jars', () => {
            expect(detectFromRoot([file('world', false), file('server.properties')])).toHaveLength(0);
        });
    });

    describe('loader capability', function () {
        it('separates mod loaders from plugin loaders', () => {
            expect(supportsMods('fabric')).toBe(true);
            expect(supportsMods('paper')).toBe(false);
            expect(supportsPlugins('paper')).toBe(true);
            expect(supportsPlugins('neoforge')).toBe(false);
            expect(supportsMods(null)).toBe(false);
            expect(supportsPlugins(null)).toBe(false);
        });
    });
});
