import { suggestSlug } from "../../../src/features/churches/slug";

/** Admin created by `npm run db:seed` (SEED_ADMIN_*). Default session of the tests (storageState). */
export const ADMIN = {
    name: process.env.SEED_ADMIN_NAME ?? "Administrator",
    email: (process.env.SEED_ADMIN_EMAIL ?? "admin@example.com").toLowerCase(),
    password: process.env.SEED_ADMIN_PASSWORD ?? "change-this-password",
};

/** Regular user (role "user") created by the global setup. Used by sign-in tests and permission checks. */
export const E2E_USER = { name: "E2E User", email: "e2e@example.com", password: "e2e-secure-password" };

/** Mailpit (docker compose) — where every e-mail sent in development/tests lands. */
export const MAILPIT_URL = process.env.E2E_MAILPIT_URL ?? "http://localhost:8025";

/** Church created by `npm run db:seed` (SEED_CHURCH_*), with ADMIN as its Church administrator. */
export const CHURCH = {
    name: process.env.SEED_CHURCH_NAME || "Advenia Church",
    slug: process.env.SEED_CHURCH_SLUG || suggestSlug(process.env.SEED_CHURCH_NAME || "Advenia Church"),
};
