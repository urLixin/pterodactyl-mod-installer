<?php

namespace Pterodactyl\Http\Controllers\Api\Client\Servers\ModInstaller;

use Pterodactyl\Models\Server;
use Illuminate\Http\JsonResponse;
use Pterodactyl\Services\ModInstaller\CurseForgeClient;
use Pterodactyl\Http\Controllers\Api\Client\ClientApiController;
use Pterodactyl\Http\Requests\Api\Client\Servers\ModInstaller\ModInstallerRequest;

/**
 * Proxies CurseForge for the Modpacks tab so the API key never reaches the browser.
 * Installing is done by the browser through the stock Wings file endpoints.
 */
class CurseForgeController extends ClientApiController
{
    public function __construct(private CurseForgeClient $curseforge)
    {
        parent::__construct();
    }

    public function status(ModInstallerRequest $request, Server $server): JsonResponse
    {
        return new JsonResponse(['configured' => $this->curseforge->configured()]);
    }

    public function search(ModInstallerRequest $request, Server $server): JsonResponse
    {
        return new JsonResponse($this->curseforge->searchModpacks(
            (string) $request->input('q', ''),
            $request->input('version'),
            (int) $request->input('page', 0),
        ));
    }

    public function files(ModInstallerRequest $request, Server $server, int $pack): JsonResponse
    {
        return new JsonResponse(['data' => $this->curseforge->packFiles($pack)]);
    }

    public function plan(ModInstallerRequest $request, Server $server, int $pack, int $file): JsonResponse
    {
        return new JsonResponse($this->curseforge->installPlan($pack, $file));
    }
}
