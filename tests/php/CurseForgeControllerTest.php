<?php

namespace Pterodactyl\Tests\Integration\Api\Client\Server\ModInstaller;

use ZipArchive;
use Illuminate\Http\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Cache;
use Pterodactyl\Models\Permission;
use Illuminate\Http\Client\Request;
use Pterodactyl\Tests\Integration\Api\Client\ClientApiIntegrationTestCase;

/** The CurseForge proxy behind the Modpacks tab. CurseForge itself is faked. */
class CurseForgeControllerTest extends ClientApiIntegrationTestCase
{
    private const KEY = 'test-key-that-must-never-leak';

    public function setUp(): void
    {
        parent::setUp();
        Cache::flush();
        config()->set('mod-installer.curseforge_key', self::KEY);
    }

    private function url($server, string $path = ''): string
    {
        return "/api/client/servers/$server->uuid/mod-installer/curseforge$path";
    }

    private function zipWith(array $manifest): string
    {
        $tmp = tempnam(sys_get_temp_dir(), 'mimtest');
        $zip = new ZipArchive();
        $zip->open($tmp, ZipArchive::OVERWRITE);
        $zip->addFromString('manifest.json', json_encode($manifest));
        $zip->addFromString('overrides/config/a.toml', 'x=1');
        $zip->close();
        $bytes = file_get_contents($tmp);
        unlink($tmp);

        return $bytes;
    }

    private function packFile(array $over = []): array
    {
        return array_merge([
            'id' => 200, 'modId' => 100, 'displayName' => 'Pack 1.0', 'fileName' => 'pack-1.0.zip',
            'downloadUrl' => 'https://edge.forgecdn.net/files/0/200/pack-1.0.zip', 'fileLength' => 1234,
            'gameVersions' => ['1.21.1', 'NeoForge'], 'releaseType' => 1, 'serverPackFileId' => null,
        ], $over);
    }

    public function testWithoutTheKeyTheTabSaysSoAndNothingIsCalled(): void
    {
        config()->set('mod-installer.curseforge_key', null);
        Http::fake();
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server))->assertOk()->assertJson(['configured' => false]);
        $this->actingAs($user)->getJson($this->url($server, '/modpacks'))
            ->assertStatus(Response::HTTP_SERVICE_UNAVAILABLE);
        Http::assertNothingSent();
    }

    public function testSearchSendsTheKeyToCurseForgeButNeverToTheBrowser(): void
    {
        Http::fake(['api.curseforge.com/v1/mods/search*' => Http::response([
            'data' => [[
                'id' => 100, 'name' => 'Test Pack', 'summary' => 's', 'slug' => 'test-pack',
                'links' => ['websiteUrl' => 'https://www.curseforge.com/minecraft/modpacks/test-pack'],
                'logo' => ['thumbnailUrl' => 'https://media.forgecdn.net/x.png'], 'downloadCount' => 5,
                'authors' => [['name' => 'someone']], 'latestFilesIndexes' => [['gameVersion' => '1.21.1']],
            ]],
            'pagination' => ['totalCount' => 1],
        ])]);
        [$user, $server] = $this->generateTestAccount();

        $response = $this->actingAs($user)->getJson($this->url($server, '/modpacks?q=test&version=1.21.1'))
            ->assertOk()
            ->assertJsonPath('items.0.name', 'Test Pack')
            ->assertJsonPath('items.0.gameVersions', ['1.21.1']);
        $this->assertStringNotContainsString(self::KEY, $response->getContent());

        Http::assertSent(fn (Request $r) => $r->hasHeader('x-api-key', self::KEY)
            && $r['gameId'] == 432 && $r['classId'] == 4471 && $r['searchFilter'] === 'test' && $r['gameVersion'] === '1.21.1');
    }

    public function testFileListHidesServerPacksAndKeepsOnlyGameVersions(): void
    {
        Http::fake(['api.curseforge.com/v1/mods/100/files*' => Http::response(['data' => [
            $this->packFile(['serverPackFileId' => 201]),
            $this->packFile(['id' => 201, 'isServerPack' => true]),
        ]])]);
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server, '/modpacks/100/files'))
            ->assertOk()
            ->assertJsonCount(1, 'data')
            ->assertJsonPath('data.0.gameVersions', ['1.21.1'])
            ->assertJsonPath('data.0.hasServerPack', true);
    }

    public function testPlanUsesTheServerPackWhenThereIsOne(): void
    {
        $zip = $this->zipWith(['minecraft' => ['version' => '1.21.1', 'modLoaders' => [['id' => 'neoforge-21.1.77', 'primary' => true]]], 'files' => []]);
        Http::fake([
            'api.curseforge.com/v1/mods/100/files/200' => Http::response(['data' => $this->packFile(['serverPackFileId' => 201])]),
            'api.curseforge.com/v1/mods/100/files/201' => Http::response(['data' => $this->packFile([
                'id' => 201, 'fileName' => 'Pack-Server.zip', 'downloadUrl' => 'https://edge.forgecdn.net/files/0/201/Pack-Server.zip', 'fileLength' => 999,
            ])]),
            'mediafilez.forgecdn.net/*' => Http::response($zip),
        ]);
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server, '/modpacks/100/files/200'))
            ->assertOk()
            ->assertJsonPath('minecraft', '1.21.1')
            ->assertJsonPath('loader', ['type' => 'neoforge', 'version' => '21.1.77'])
            ->assertJsonPath('serverPack.fileName', 'Pack-Server.zip')
            ->assertJsonPath('serverPack.size', 999)
            // Wings refuses redirects, so the edge.forgecdn.net 302 is skipped up front.
            ->assertJsonPath('serverPack.url', 'https://mediafilez.forgecdn.net/files/0/201/Pack-Server.zip')
            ->assertJsonPath('mods', []);
    }

    public function testPlanFromTheManifestSortsModsIntoDownloadableBlockedAndClientOnly(): void
    {
        $zip = $this->zipWith([
            'minecraft' => ['version' => '1.20.1', 'modLoaders' => [['id' => 'forge-47.2.0', 'primary' => true]]],
            'files' => [
                ['projectID' => 1, 'fileID' => 11, 'required' => true],
                ['projectID' => 2, 'fileID' => 22, 'required' => true],
                ['projectID' => 3, 'fileID' => 33, 'required' => true],
                ['projectID' => 4, 'fileID' => 44, 'required' => false],
            ],
        ]);
        Http::fake([
            'api.curseforge.com/v1/mods/100/files/200' => Http::response(['data' => $this->packFile()]),
            'api.curseforge.com/v1/mods/files' => Http::response(['data' => [
                ['id' => 11, 'modId' => 1, 'fileName' => 'jei.jar', 'downloadUrl' => 'https://edge.forgecdn.net/files/0/11/jei.jar', 'fileLength' => 10, 'gameVersions' => ['1.20.1', 'Forge']],
                ['id' => 22, 'modId' => 2, 'fileName' => 'blocked.jar', 'downloadUrl' => null, 'fileLength' => 20, 'gameVersions' => ['1.20.1']],
                ['id' => 33, 'modId' => 3, 'fileName' => 'oculus.jar', 'downloadUrl' => 'https://edge.forgecdn.net/files/0/33/oculus.jar', 'fileLength' => 30, 'gameVersions' => ['1.20.1', 'Client']],
            ]]),
            'api.curseforge.com/v1/mods' => Http::response(['data' => [
                ['id' => 1, 'name' => 'JEI', 'links' => ['websiteUrl' => 'https://cf/jei']],
                ['id' => 2, 'name' => 'Blocked Mod', 'links' => ['websiteUrl' => 'https://cf/blocked']],
                ['id' => 3, 'name' => 'Oculus', 'links' => ['websiteUrl' => 'https://cf/oculus']],
            ]]),
            'mediafilez.forgecdn.net/*' => Http::response($zip),
        ]);
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server, '/modpacks/100/files/200'))
            ->assertOk()
            ->assertJsonPath('loader', ['type' => 'forge', 'version' => '47.2.0'])
            ->assertJsonPath('serverPack', null)
            ->assertJsonPath('mods.0.fileName', 'jei.jar')
            ->assertJsonCount(1, 'mods')
            ->assertJsonPath('blocked.0.name', 'Blocked Mod')
            ->assertJsonPath('clientOnly.0.name', 'Oculus');

        // Optional manifest entries are not asked for.
        Http::assertSent(fn (Request $r) => str_ends_with($r->url(), '/v1/mods/files') && $r['fileIds'] === [11, 22, 33]);
    }

    public function testPlanListsRequiredModsThatCurseForgeNoLongerHas(): void
    {
        $zip = $this->zipWith([
            'minecraft' => ['version' => '1.20.1', 'modLoaders' => [['id' => 'forge-47.2.0', 'primary' => true]]],
            'files' => [
                ['projectID' => 1, 'fileID' => 11, 'required' => true],
                ['projectID' => 2, 'fileID' => 22, 'required' => true],
                ['projectID' => 3, 'fileID' => 33, 'required' => true],
                ['projectID' => 4, 'fileID' => 44, 'required' => false],
            ],
        ]);
        Http::fake([
            'api.curseforge.com/v1/mods/100/files/200' => Http::response(['data' => $this->packFile()]),
            // Only the first file still exists; the third mod is gone altogether.
            'api.curseforge.com/v1/mods/files' => Http::response(['data' => [
                ['id' => 11, 'modId' => 1, 'fileName' => 'jei.jar', 'downloadUrl' => 'https://edge.forgecdn.net/files/0/11/jei.jar', 'fileLength' => 10, 'gameVersions' => ['1.20.1']],
            ]]),
            'api.curseforge.com/v1/mods' => Http::response(['data' => [
                ['id' => 1, 'name' => 'JEI', 'links' => ['websiteUrl' => 'https://cf/jei']],
                ['id' => 2, 'name' => 'Old Mod', 'links' => ['websiteUrl' => 'https://cf/old']],
            ]]),
            'mediafilez.forgecdn.net/*' => Http::response($zip),
        ]);
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server, '/modpacks/100/files/200'))
            ->assertOk()
            ->assertJsonCount(1, 'mods')
            ->assertJsonCount(2, 'blocked')
            ->assertJsonPath('blocked.0.name', 'Old Mod (file 22 is no longer on CurseForge)')
            ->assertJsonPath('blocked.0.url', 'https://cf/old')
            ->assertJsonPath('blocked.1.name', 'CurseForge project 3 (file 33 is no longer on CurseForge)');
    }

    public function testAFileFromAnotherModIsRefused(): void
    {
        Http::fake(['api.curseforge.com/v1/mods/100/files/200' => Http::response(['data' => $this->packFile(['modId' => 999])])]);
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server, '/modpacks/100/files/200'))->assertNotFound();
    }

    public function testSubuserWithoutFileCreateIsRefused(): void
    {
        Http::fake();
        [$user, $server] = $this->generateTestAccount([Permission::ACTION_FILE_READ]);

        $this->actingAs($user)->getJson($this->url($server, '/modpacks'))->assertForbidden();
        Http::assertNothingSent();
    }

    public function testAnotherUsersServerIsNotFound(): void
    {
        [, $server] = $this->generateTestAccount();
        [$user] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server))->assertNotFound();
    }

    public function testBadVersionFilterIsRejected(): void
    {
        Http::fake();
        [$user, $server] = $this->generateTestAccount();

        $this->actingAs($user)->getJson($this->url($server, '/modpacks?version=../../etc'))->assertUnprocessable();
    }
}
