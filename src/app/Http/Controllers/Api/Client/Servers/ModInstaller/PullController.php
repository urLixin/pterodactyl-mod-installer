<?php

namespace Pterodactyl\Http\Controllers\Api\Client\Servers\ModInstaller;

use Illuminate\Http\Response;
use Pterodactyl\Models\Server;
use Illuminate\Http\JsonResponse;
use Pterodactyl\Facades\Activity;
use Pterodactyl\Repositories\Wings\DaemonFileRepository;
use Pterodactyl\Http\Controllers\Api\Client\ClientApiController;
use Pterodactyl\Http\Requests\Api\Client\Servers\ModInstaller\ModInstallerRequest;

/**
 * Queues a Wings download, like the stock files/pull endpoint, for mod hosts only.
 *
 * The stock endpoint allows 5 pulls per 10 minutes per server, and a modpack needs one
 * per mod. Limiting the hosts to the mod CDNs keeps this from being a general download proxy.
 */
class PullController extends ClientApiController
{
    private const HOSTS = [
        'cdn.modrinth.com',
        'mediafilez.forgecdn.net',
        'edge.forgecdn.net',
        'maven.minecraftforge.net',
        'maven.neoforged.net',
    ];

    public function __construct(private DaemonFileRepository $files)
    {
        parent::__construct();
    }

    public function __invoke(ModInstallerRequest $request, Server $server): JsonResponse
    {
        $data = $request->validate([
            'url' => ['required', 'string', 'max:2048', 'url', function ($attribute, $value, $fail) {
                $url = parse_url($value);
                if (($url['scheme'] ?? '') !== 'https' || isset($url['user']) || isset($url['port'])
                    || !in_array(strtolower($url['host'] ?? ''), self::HOSTS, true)) {
                    $fail('Only downloads from Modrinth, CurseForge and the Forge/NeoForge mavens are allowed.');
                }
            }],
            'directory' => 'required|string|max:255',
            'filename' => ['required', 'string', 'max:255', 'regex:/^[^\/\\\\]+$/', 'not_in:.,..'],
        ]);

        $this->files->setServer($server)->pull($data['url'], $data['directory'], [
            'filename' => $data['filename'],
            'use_header' => false,
            'foreground' => false,
        ]);

        Activity::event('server:file.pull')
            ->property('directory', $data['directory'])
            ->property('url', $data['url'])
            ->log();

        return new JsonResponse([], Response::HTTP_NO_CONTENT);
    }
}
