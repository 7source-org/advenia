import { type APIRequestContext, type Browser, type BrowserContext, expect } from "@playwright/test";
import { waitForEmail } from "./mailpit";
import { type TestUser, newUserContext } from "./users";

/**
 * An English-speaking Church in Kenya; its first administrator is `administratorEmail`, invited "as Church
 * administrator" (linked at once only when it is the creator's own). It starts with no default Ministry, so tests see
 * only the Ministries they create.
 */
export const kenyaChurch = (id: string, administratorEmail = `admin-${id}@example.com`) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
    administratorEmail,
    administratorName: `Admin ${id}`,
    defaultMinistries: [] as string[],
});

/** Unique suffix for names and slugs (tests run in parallel against one database). */
export const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;

/** A login and its signed-in browser context, as `newUserContext` gives them. */
export type SignedInLogin = { context: BrowserContext; user: TestUser };

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * The login accepts the Invitation `church` e-mailed to it last, from its own session (a merge: it stays signed in).
 * Unique Church names keep one login's Invitations from different Churches apart.
 */
export async function acceptInvitationFrom(church: { name: string }, login: SignedInLogin) {
    const { link } = await waitForEmail(login.user.email, { subject: new RegExp(`^${escaped(church.name)} invited you to`) });
    const token = new URL(link!).pathname.split("/").at(-1)!;
    const accepted = await login.context.request.post(`/api/v1/invitations/${token}/accept`, { data: {} });
    expect(accepted.status()).toBe(200);
    return (await accepted.json()) as { personId: string };
}

/**
 * Creates a Church (as the Instance administrator `request`) whose first administrator is `administrator`'s login:
 * invited "as Church administrator", then accepted from its session. `data` overrides the Church's settings.
 */
export async function createChurchRunBy(
    request: APIRequestContext,
    administrator: SignedInLogin,
    data: Partial<ReturnType<typeof kenyaChurch>> = {},
) {
    const response = await request.post("/api/v1/churches", { data: { ...kenyaChurch(unique(), administrator.user.email), ...data } });
    expect(response.status()).toBe(201);
    const church = await response.json();
    await acceptInvitationFrom(church, administrator);
    return church;
}

/**
 * A Church whose first administrator is a brand-new login, and that login's browser context. The shared admin only
 * reads a Church it doesn't run: acts inside it (registering people, deactivating a Link) go through this administrator.
 */
export async function churchRunByNewLogin(request: APIRequestContext, browser: Browser, baseURL: string) {
    const administrator = await newUserContext(browser, baseURL);
    return { church: await createChurchRunBy(request, administrator), administrator };
}

/**
 * Ties an existing login to a Church as its people do: one of its administrators (`api`) registers a Person with the
 * login's e-mail and invites it, and the login accepts. Its Person id in the Church.
 */
export async function linkToChurch(
    api: APIRequestContext,
    church: { id: string; name: string },
    login: SignedInLogin,
    { asChurchAdministrator = false } = {},
) {
    const churchId = church.id;
    const registered = await api.post(`/api/v1/churches/${churchId}/persons`, { data: { name: login.user.name, email: login.user.email } });
    expect(registered.status()).toBe(201);
    const person = await registered.json();
    const sent = await api.post(`/api/v1/churches/${churchId}/persons/${person.id}/invitation`, { data: { asChurchAdministrator } });
    expect(sent.status()).toBe(201);
    return (await acceptInvitationFrom(church, login)).personId;
}
