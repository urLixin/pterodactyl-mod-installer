<?php

use Illuminate\Support\Facades\Route;
use Pterodactyl\Http\Controllers\Api\Client\Servers\ModInstaller\PullController;
use Pterodactyl\Http\Controllers\Api\Client\Servers\ModInstaller\CurseForgeController;

/*
 * Mod installer routes. Required from inside the /servers/{server} group of
 * routes/api-client.php, so they inherit its middleware (server access, ownership checks).
 */
Route::group(['prefix' => '/mod-installer/curseforge', 'middleware' => 'throttle:60,1'], function () {
    Route::get('/', [CurseForgeController::class, 'status']);
    Route::get('/modpacks', [CurseForgeController::class, 'search']);
    Route::get('/modpacks/{pack}/files', [CurseForgeController::class, 'files'])->whereNumber('pack');
    Route::get('/modpacks/{pack}/files/{file}', [CurseForgeController::class, 'plan'])->whereNumber(['pack', 'file']);
});

// Downloads from the mod CDNs only; replaces the stock files/pull for installs (5 per 10 minutes per server).
Route::post('/mod-installer/pull', PullController::class)->middleware('throttle:120,1,mod-installer-pull');
