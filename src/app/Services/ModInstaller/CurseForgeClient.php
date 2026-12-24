<?php

namespace Pterodactyl\Services\ModInstaller;

use Illuminate\Support\Arr;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Cache;
use Illuminate\Http\Client\PendingRequest;
use Symfony\Component\HttpKernel\Exception\HttpException;

/**
 * The few CurseForge API calls the modpack installer needs. The API key stays on the panel:
 * the browser only ever sees what these methods return.
 */
class CurseForgeClient
{
    public const MINECRAFT = 432;
    public const MODPACKS = 4471;
    /** Largest client pack zip the panel downloads to read its manifest. */
    public const MAX_PACK_BYTES = 250 * 1024 * 1024;

    public function configured(): bool
    {
        return filled(config('mod-installer.curseforge_key'));
    }

    public function searchModpacks(string $query, ?string $gameVersion, int $page): array
    {
        $params = array_filter([
            'gameId' => self::MINECRAFT,
            'classId' => self::MODPACKS,
            'searchFilter' => $query ?: null,
            'gameVersion' => $gameVersion ?: null,
            'sortField' => 2, // popularity
            'sortOrder' => 'desc',
            'pageSize' => 20,
            'index' => $page * 20,
        ], fn ($v) => $v !== null);

        return Cache::remember('mod-installer:cf:search:' . md5(json_encode($params)), 300, function () use ($params) {
            $body = $this->get('/v1/mods/search', $params);

            return [
                'items' => array_map(fn (array $m) => $this->pack($m), $body['data'] ?? []),
                'total' => (int) Arr::get($body, 'pagination.totalCount', 0),
            ];
        });
    }

    public function packFiles(int $modId): array
    {
        return Cache::remember("mod-installer:cf:files:$modId", 300, function () use ($modId) {
            $body = $this->get("/v1/mods/$modId/files", ['pageSize' => 50]);
            $files = array_filter($body['data'] ?? [], fn (array $f) => !($f['isServerPack'] ?? false));

            return array_values(array_map(fn (array $f) => [
                'id' => $f['id'],
                'name' => $f['displayName'] ?? $f['fileName'],
                'date' => $f['fileDate'] ?? null,
                'release' => [1 => 'release', 2 => 'beta', 3 => 'alpha'][$f['releaseType'] ?? 1] ?? 'release',
                'gameVersions' => array_values(array_filter($f['gameVersions'] ?? [], fn ($v) => preg_match('/^\d/', $v))),
                'hasServerPack' => !empty($f['serverPackFileId']),
            ], $files));
        });
    }

    /**
     * Everything the browser needs to install one pack version: the server pack when the
     * author ships one, otherwise every mod file from the manifest that CurseForge lets
     * third parties download, plus the client zip for its overrides/ folder.
     */
    public function installPlan(int $modId, int $fileId): array
    {
        return Cache::remember("mod-installer:cf:plan:$modId:$fileId", 3600, function () use ($modId, $fileId) {
            $file = $this->get("/v1/mods/$modId/files/$fileId")['data'] ?? null;
            if (!$file || (int) ($file['modId'] ?? 0) !== $modId) {
                throw new HttpException(404, 'That modpack file does not exist.');
            }

            $manifest = $this->manifest($file);
            $plan = [
                'pack' => ['name' => $file['displayName'] ?? $file['fileName'], 'fileId' => $fileId],
                'minecraft' => Arr::get($manifest, 'minecraft.version'),
                'loader' => $this->loader($manifest),
                'packZip' => $this->download($file),
                'serverPack' => null,
                'mods' => [],
                'blocked' => [],
                'clientOnly' => [],
            ];

            if (!empty($file['serverPackFileId'])) {
                $server = $this->get("/v1/mods/$modId/files/{$file['serverPackFileId']}")['data'] ?? null;
                if ($server && $this->download($server)['url']) {
                    $plan['serverPack'] = $this->download($server);

                    return $plan;
                }
            }

            return array_merge($plan, $this->manifestMods($manifest));
        });
    }

    private function manifestMods(array $manifest): array
    {
        $wanted = collect($manifest['files'] ?? [])->filter(fn ($f) => ($f['required'] ?? true) && isset($f['fileID'], $f['projectID']));
        if ($wanted->isEmpty()) {
            return ['mods' => [], 'blocked' => [], 'clientOnly' => []];
        }

        $files = collect($wanted->pluck('fileID')->chunk(100))
            ->flatMap(fn ($ids) => $this->post('/v1/mods/files', ['fileIds' => $ids->values()->all()])['data'] ?? []);
        $names = collect($wanted->pluck('projectID')->unique()->chunk(100))
            ->flatMap(fn ($ids) => $this->post('/v1/mods', ['modIds' => $ids->values()->all(), 'filterPcOnly' => false])['data'] ?? [])
            ->mapWithKeys(fn ($m) => [$m['id'] => ['name' => $m['name'], 'url' => Arr::get($m, 'links.websiteUrl')]]);

        $out = ['mods' => [], 'blocked' => [], 'clientOnly' => []];
        foreach ($files as $f) {
            $meta = $names[$f['modId']] ?? ['name' => $f['displayName'] ?? $f['fileName'], 'url' => null];
            $versions = $f['gameVersions'] ?? [];
            // CurseForge tags newer files with the side they run on. A file tagged Client
            // and not Server does nothing on a dedicated server and some crash it.
            if (in_array('Client', $versions, true) && !in_array('Server', $versions, true)) {
                $out['clientOnly'][] = ['name' => $meta['name'], 'url' => $meta['url']];
                continue;
            }
            $dl = $this->download($f);
            if (!$dl['url']) {
                $out['blocked'][] = ['name' => $meta['name'], 'url' => $meta['url'], 'fileName' => $f['fileName']];
                continue;
            }
            $out['mods'][] = $dl + ['name' => $meta['name']];
        }

        // CurseForge leaves deleted files out of its answer. The pack still needs them, so
        // they are listed for a manual upload instead of going missing without a word.
        $found = $files->pluck('id')->all();
        foreach ($wanted as $f) {
            if (!in_array($f['fileID'], $found)) {
                $meta = $names[$f['projectID']] ?? ['name' => "CurseForge project {$f['projectID']}", 'url' => null];
                $out['blocked'][] = [
                    'name' => "{$meta['name']} (file {$f['fileID']} is no longer on CurseForge)",
                    'url' => $meta['url'],
                    'fileName' => "file {$f['fileID']}",
                ];
            }
        }

        return $out;
    }

    /** Reads manifest.json out of the client pack zip (the only place the loader version lives). */
    private function manifest(array $file): array
    {
        $dl = $this->download($file);
        if (!$dl['url']) {
            throw new HttpException(422, 'The author of this modpack does not allow third-party downloads.');
        }
        if ($dl['size'] > self::MAX_PACK_BYTES) {
            throw new HttpException(422, 'This modpack file is too large to read.');
        }

        $tmp = tempnam(sys_get_temp_dir(), 'mim');
        try {
            Http::timeout(120)->withOptions(['sink' => $tmp])->get($dl['url'])->throw();
            $zip = new \ZipArchive();
            if ($zip->open($tmp) !== true || ($json = $zip->getFromName('manifest.json')) === false) {
                throw new HttpException(422, 'This modpack file has no manifest.json.');
            }
            $zip->close();

            return json_decode($json, true) ?: [];
        } finally {
            @unlink($tmp);
        }
    }

    /** "forge-47.2.0", "neoforge-21.1.77", "fabric-0.16.9", "quilt-0.26.0". */
    private function loader(array $manifest): ?array
    {
        $loaders = Arr::get($manifest, 'minecraft.modLoaders', []);
        $primary = collect($loaders)->firstWhere('primary', true) ?? ($loaders[0] ?? null);
        if (!$primary || !preg_match('/^(forge|neoforge|fabric|quilt)-(.+)$/', $primary['id'] ?? '', $m)) {
            return null;
        }

        return ['type' => $m[1], 'version' => $m[2]];
    }

    private function download(array $file): array
    {
        $url = $file['downloadUrl'] ?? null;

        return [
            // edge.forgecdn.net answers 302 to mediafilez.forgecdn.net, and Wings refuses redirects.
            // ponytail: fixed host swap; resolve the Location header instead if CurseForge moves its CDN again.
            'url' => $url ? preg_replace('#^https://edge\.forgecdn\.net/#', 'https://mediafilez.forgecdn.net/', $url) : null,
            'fileName' => basename($file['fileName'] ?? 'file'),
            'size' => (int) ($file['fileLength'] ?? 0),
        ];
    }

    private function pack(array $m): array
    {
        return [
            'id' => $m['id'],
            'name' => $m['name'],
            'summary' => $m['summary'] ?? '',
            'slug' => $m['slug'] ?? '',
            'url' => Arr::get($m, 'links.websiteUrl'),
            'logo' => Arr::get($m, 'logo.thumbnailUrl'),
            'downloads' => (int) ($m['downloadCount'] ?? 0),
            'authors' => array_values(array_map(fn ($a) => $a['name'], $m['authors'] ?? [])),
            'gameVersions' => array_values(array_unique(array_filter(
                array_map(fn ($i) => $i['gameVersion'] ?? null, $m['latestFilesIndexes'] ?? [])
            ))),
        ];
    }

    private function http(): PendingRequest
    {
        if (!$this->configured()) {
            throw new HttpException(503, 'CurseForge is not set up on this panel: add CURSEFORGE_API_KEY to .env.');
        }

        return Http::baseUrl('https://api.curseforge.com')->timeout(20)->acceptJson()
            ->withHeaders(['x-api-key' => config('mod-installer.curseforge_key')]);
    }

    private function get(string $path, array $query = []): array
    {
        return $this->check($this->http()->get($path, $query));
    }

    private function post(string $path, array $body): array
    {
        return $this->check($this->http()->post($path, $body));
    }

    private function check($response): array
    {
        if ($response->status() === 403) {
            throw new HttpException(502, 'CurseForge refused the API key.');
        }
        if ($response->status() === 404) {
            throw new HttpException(404, 'CurseForge has no such modpack or file.');
        }
        if (!$response->successful()) {
            throw new HttpException(502, 'CurseForge did not answer (HTTP ' . $response->status() . ').');
        }

        return $response->json() ?? [];
    }
}
