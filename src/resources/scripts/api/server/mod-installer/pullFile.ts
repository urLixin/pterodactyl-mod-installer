import http from '@/api/http';

export interface PullFileOptions {
    /** Directory to drop the file into, relative to the server root. */
    directory?: string;
    /** Override the filename instead of inferring it from the URL. */
    filename?: string;
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Asks Wings to download a remote file straight onto the server; the jar never
 * passes through the browser. The download is queued, so this returns before it lands.
 *
 * Goes through the add-on's own endpoint: the stock files/pull allows 5 pulls per
 * 10 minutes per server, and a modpack needs one per mod. A 429, or Wings at its
 * limit of 3 downloads per server, waits and retries.
 */
export default async (uuid: string, url: string, options: PullFileOptions = {}): Promise<void> => {
    const filename = options.filename ?? decodeURIComponent(new URL(url).pathname.split('/').pop() || 'file');
    for (let attempt = 0; ; attempt++) {
        try {
            await http.post(`/api/client/servers/${uuid}/mod-installer/pull`, {
                url,
                directory: options.directory ?? '/',
                filename,
            });
            return;
        } catch (error: any) {
            const status = error?.response?.status;
            // Wings runs at most 3 downloads per server and answers 400 to a fourth.
            const busy = status === 400 && /simultaneous/i.test(JSON.stringify(error.response.data ?? ''));
            if ((status !== 429 && !busy) || attempt >= 60) throw error;
            const retryAfter = Number(error.response.headers?.['retry-after']);
            await wait(busy ? 2000 : (retryAfter > 0 ? retryAfter : 10) * 1000);
        }
    }
};
