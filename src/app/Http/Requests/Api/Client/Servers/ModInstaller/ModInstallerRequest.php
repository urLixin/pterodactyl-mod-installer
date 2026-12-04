<?php

namespace Pterodactyl\Http\Requests\Api\Client\Servers\ModInstaller;

use Pterodactyl\Models\Permission;
use Pterodactyl\Contracts\Http\ClientPermissionsRequest;
use Pterodactyl\Http\Requests\Api\Client\ClientApiRequest;

/**
 * Every mod installer endpoint ends in files being written to the server, so it needs the
 * same permission as uploading or pulling a file.
 */
class ModInstallerRequest extends ClientApiRequest implements ClientPermissionsRequest
{
    public function permission(): string
    {
        return Permission::ACTION_FILE_CREATE;
    }

    public function rules(): array
    {
        return [
            'q' => 'sometimes|nullable|string|max:100',
            'version' => ['sometimes', 'nullable', 'string', 'max:20', 'regex:/^[0-9][0-9a-z.\-]*$/i'],
            'page' => 'sometimes|integer|min:0|max:500',
        ];
    }
}
