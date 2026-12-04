import { useEffect, useState } from 'react';
import { ServerContext } from '@/state/server';
import detectServer, { Detection, emptyDetection } from '@/lib/mod-installer/detectServer';

export interface DetectionState {
    detection: Detection;
    loading: boolean;
    refresh: () => void;
}

/**
 * Detects the server's loader and Minecraft version for the current server.
 *
 * Detection reads files, so it is deliberately kept out of render and behind a
 * loading flag: the installer pages wait for it before their first search so
 * results are filtered to the right loader on the very first paint rather than
 * flashing a wrong list.
 */
export default (): DetectionState => {
    const uuid = ServerContext.useStoreState((state) => state.server.data!.uuid);
    const invocation = ServerContext.useStoreState((state) => state.server.data?.invocation ?? '');
    const variables = ServerContext.useStoreState((state) => state.server.data?.variables ?? []);

    const [detection, setDetection] = useState<Detection>(emptyDetection);
    const [loading, setLoading] = useState(true);
    const [nonce, setNonce] = useState(0);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);

        detectServer({ uuid, invocation, variables })
            .then((result) => {
                if (cancelled) return;
                setDetection(result);
                setLoading(false);
            })
            .catch(() => {
                if (cancelled) return;
                setDetection(emptyDetection);
                setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [uuid, invocation, nonce]);

    return { detection, loading, refresh: () => setNonce((n) => n + 1) };
};
