import http from '@/api/http';

export interface PullFileOptions {
    /** Directory to drop the file into, relative to the server root. */
    directory?: string;
    /** Override the filename instead of inferring it from the URL. */
    filename?: string;
    /** Use the Content-Disposition header to name the file. */
    useHeader?: boolean;
    /** Block until the download finishes rather than queueing it. */
    foreground?: boolean;
}

/**
 * Asks Wings to download a remote file straight onto the server.
 *
 * This is what makes the plugin installer and version controller possible
 * without any backend work: the jar never passes through the browser.
 */
export default (uuid: string, url: string, options: PullFileOptions = {}): Promise<void> => {
    return new Promise((resolve, reject) => {
        http.post(`/api/client/servers/${uuid}/files/pull`, {
            url,
            directory: options.directory ?? '/',
            filename: options.filename,
            use_header: options.useHeader ?? false,
            foreground: options.foreground ?? true,
        })
            .then(() => resolve())
            .catch(reject);
    });
};
