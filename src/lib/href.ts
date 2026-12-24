/** The address `path` with these query parameters of `current` changed (null removes one), the rest kept. */
export function hrefWith(path: string, current: URLSearchParams, changes: Record<string, string | null>): string {
    const params = new URLSearchParams(current);
    for (const [key, value] of Object.entries(changes)) {
        if (value === null) params.delete(key);
        else params.set(key, value);
    }
    const query = params.toString();
    return query ? `${path}?${query}` : path;
}
