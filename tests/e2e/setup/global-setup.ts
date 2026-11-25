import { type FullConfig, request } from "@playwright/test";
import { ADMIN, CHURCH, E2E_USER } from "./accounts";

export { ADMIN, E2E_USER };

// Runs once before the tests (after Playwright starts the server). Requires `docker compose up -d` and
// `npm run db:seed` (the admin). Tests start signed in as the admin (`use.storageState`); tests about regular users
// sign in as E2E_USER; tests that change user state create their own user (./users.ts).
export default async function globalSetup(config: FullConfig) {
    const { baseURL, storageState } = config.projects[0].use;
    // Better Auth rejects POSTs without an Origin header (CSRF protection)
    const api = await request.newContext({ baseURL, extraHTTPHeaders: { Origin: baseURL! } });

    // Regular user: created on the first run (afterwards the API answers "already exists" and we move on)
    await api.post("/api/auth/sign-up/email", { data: E2E_USER });

    const signIn = await api.post("/api/auth/sign-in/email", { data: { email: ADMIN.email, password: ADMIN.password } });
    if (!signIn.ok()) {
        throw new Error(`Admin sign-in failed (${signIn.status()}): run \`npm run db:seed\` first. ${await signIn.text()}`);
    }

    // The tests land the admin on the seeded Church (SEED_CHURCH_*)
    const churches = (await (await api.get("/api/v1/me/churches?pageSize=100")).json()) as { data: { slug: string }[] };
    if (!churches.data.some(({ slug }) => slug === CHURCH.slug)) {
        throw new Error(`The admin isn't linked to the Church "${CHURCH.slug}": set SEED_CHURCH_NAME and run \`npm run db:seed\`.`);
    }

    await api.storageState({ path: storageState as string });
    await api.dispose();
}
