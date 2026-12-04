<?php

namespace Pterodactyl\Tests\Integration\Api\Client\Server\ModInstaller;

use Mockery\MockInterface;
use Pterodactyl\Models\Permission;
use GuzzleHttp\Psr7\Response;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Tests\Integration\Api\Client\ClientApiIntegrationTestCase;

class PullControllerTest extends ClientApiIntegrationTestCase
{
    private function url($server): string
    {
        return "/api/client/servers/$server->uuid/mod-installer/pull";
    }

    private function body(array $over = []): array
    {
        return $over + ['url' => 'https://cdn.modrinth.com/data/AANobbMI/versions/1/sodium.jar', 'directory' => '/mods', 'filename' => 'sodium.jar'];
    }

    public function testAnAllowedDownloadIsQueuedOnWingsAndLogged(): void
    {
        [$user, $server] = $this->generateTestAccount();
        $this->mock(DaemonFileRepository::class, function (MockInterface $mock) {
            $mock->expects('setServer')->andReturnSelf();
            $mock->expects('pull')
                ->with('https://cdn.modrinth.com/data/AANobbMI/versions/1/sodium.jar', '/mods', ['filename' => 'sodium.jar', 'use_header' => false, 'foreground' => false])
                ->andReturn(new Response());
        });

        $this->actingAs($user)->postJson($this->url($server), $this->body())->assertNoContent();
        $this->assertActivityFor('server:file.pull', $user, $server);
    }

    public function testThePanelsFivePullLimitDoesNotApply(): void
    {
        // Stock Pterodactyl allows 5 pulls per 10 minutes per server; a modpack needs hundreds.
        [$user, $server] = $this->generateTestAccount();
        $this->mock(DaemonFileRepository::class, function (MockInterface $mock) {
            $mock->allows('setServer')->andReturnSelf();
            $mock->allows('pull')->andReturn(new Response());
        });

        for ($i = 0; $i < 8; ++$i) {
            $this->actingAs($user)->postJson($this->url($server), $this->body(['filename' => "m$i.jar"]))->assertNoContent();
        }
    }

    public function testOnlyKnownModHostsCanBeDownloaded(): void
    {
        [$user, $server] = $this->generateTestAccount();
        $this->mock(DaemonFileRepository::class, fn (MockInterface $mock) => $mock->expects('pull')->never());

        foreach ([
            'https://example.com/evil.jar',
            'http://cdn.modrinth.com/data/x.jar',
            'https://cdn.modrinth.com.evil.test/x.jar',
            'https://user@169.254.169.254/latest',
        ] as $url) {
            $this->actingAs($user)->postJson($this->url($server), $this->body(['url' => $url]))->assertUnprocessable();
        }
    }

    public function testAFilenameCannotLeaveTheDirectory(): void
    {
        [$user, $server] = $this->generateTestAccount();
        $this->mock(DaemonFileRepository::class, fn (MockInterface $mock) => $mock->expects('pull')->never());

        $this->actingAs($user)->postJson($this->url($server), $this->body(['filename' => '../server.jar']))->assertUnprocessable();
    }

    public function testAUserWhoCannotCreateFilesCannotPull(): void
    {
        [$user, $server] = $this->generateTestAccount([Permission::ACTION_FILE_READ]);

        $this->actingAs($user)->postJson($this->url($server), $this->body())->assertForbidden();
    }
}
