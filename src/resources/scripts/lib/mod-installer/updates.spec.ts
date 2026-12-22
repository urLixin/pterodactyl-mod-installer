import { compatibleLoaders } from '@/lib/mod-installer/updates';

describe('@/lib/mod-installer/updates.ts', function () {
    describe('compatibleLoaders()', function () {
        it('includes the builds a fork also runs', function () {
            expect(compatibleLoaders('paper')).toEqual(['paper', 'spigot', 'bukkit']);
            expect(compatibleLoaders('quilt')).toEqual(['quilt', 'fabric']);
            expect(compatibleLoaders('waterfall')).toEqual(['waterfall', 'bungeecord']);
        });

        it('does not offer a loader builds it cannot run', function () {
            expect(compatibleLoaders('fabric')).toEqual(['fabric']);
            expect(compatibleLoaders('neoforge')).toEqual(['neoforge']);
            expect(compatibleLoaders('bungeecord')).toEqual(['bungeecord']);
        });
    });
});
