// Runs before `tests/db/setup.ts` (and before `@/lib/db` or `@/lib/env` are imported) so each Vitest worker connects
// to its own isolated Postgres database: `<base>` for worker 1, `<base>_w2..wN` for additional workers.
const poolId = Number(process.env.VITEST_POOL_ID ?? "1");
if (Number.isInteger(poolId) && poolId > 1 && process.env.DATABASE_URL) {
    const url = new URL(process.env.DATABASE_URL);
    const base = decodeURIComponent(url.pathname.slice(1));
    url.pathname = `/${encodeURIComponent(`${base}_w${poolId}`)}`;
    process.env.DATABASE_URL = url.toString();
}
