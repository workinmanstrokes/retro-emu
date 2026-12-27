export function ensureVerified(out: string, sha: string, download: () => Promise<Uint8Array>): Promise<'cached' | 'fetched' | 'replaced'>;
