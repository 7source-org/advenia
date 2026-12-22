import { resolveChurchContext } from "@/features/churches/service";
import { auth, sessionActor } from "@/lib/auth";
import { expect, it } from "vitest";
import { queuedEmails } from "@test/db/emails";
import { createLogin, providerOnlyLogin, createChurchRow, linkLogin, apiKeyActorFor, signedInLogin } from "@test/db/factories";
import { changePassword, signIn, register, requestPasswordReset } from "./service";

const headers = new Headers({ "x-forwarded-for": "192.0.2.17" });

it("accepts known and unknown addresses alike and limits repeated recovery requests", async () => {
    const { email } = await createLogin();
    const unknown = { email: "unknown@example.org" };
    await expect(requestPasswordReset(unknown, headers)).resolves.toBeUndefined();
    expect(await queuedEmails()).toHaveLength(0);
    await expect(requestPasswordReset({ email }, headers)).resolves.toBeUndefined();
    expect(await queuedEmails()).toMatchObject([
        { to: email, template: "reset-password", props: { url: expect.stringContaining("callbackURL=%2Freset-password") } },
    ]);
    await requestPasswordReset(unknown, headers);
    await expect(requestPasswordReset({ email }, headers)).rejects.toMatchObject({ status: 429, code: "TOO_MANY_REQUESTS" });
});

it("requires a live session and the current password, then replaces the session", async () => {
    const { login, actor, headers } = await signedInLogin({ email: "owner@example.com" });
    headers.set("expo-origin", "advenia://");
    const input = { currentPassword: "a-long-password", newPassword: "new-long-password" };
    await expect(changePassword(apiKeyActorFor(login), input, headers)).rejects.toMatchObject({ status: 403, code: "SESSION_REQUIRED" });
    await expect(changePassword(actor, { ...input, currentPassword: "wrong" }, headers)).rejects.toMatchObject({
        status: 401,
        code: "INVALID_CREDENTIALS",
    });
    const result = await changePassword(actor, input, headers);
    const cookie = result.cookies.map((value) => value.split(";")[0]).join("; ");
    expect((await auth.api.getSession({ headers: { cookie } }))?.user.id).toBe(login.id);
    expect(await auth.api.getSession({ headers })).toBeNull();
    await expect(
        changePassword(actor, { currentPassword: input.newPassword, newPassword: input.currentPassword }, headers),
    ).rejects.toMatchObject({ status: 401, code: "UNAUTHORIZED" });
});

it("adds a first password to a provider login on a closed Instance without replacing its Person or Links", async () => {
    const { login, headers: old } = await providerOnlyLogin("provider@example.com");
    const credentials = { email: login.email, password: "new-password" };
    await expect(register({ ...credentials, name: login.name }, headers)).rejects.toMatchObject({ code: "SIGN_UP_DISABLED" });
    await expect(signIn(credentials, headers)).rejects.toMatchObject({ code: "INVALID_CREDENTIALS" });
    const links = [await linkLogin(login, await createChurchRow()), await linkLogin(login, await createChurchRow())];
    await requestPasswordReset(credentials, headers);
    const [mail] = await queuedEmails();
    expect(mail).toMatchObject({ template: "reset-password", locale: "es-419", to: login.email });
    if (mail.template !== "reset-password") throw new Error("Expected reset email");
    const callback = await auth.handler(new Request(mail.props.url));
    const destination = new URL(callback.headers.get("location")!);
    expect(destination.pathname).toBe("/reset-password");
    const body = { token: destination.searchParams.get("token")!, newPassword: credentials.password };
    await auth.api.resetPassword({ body });
    expect(await auth.api.getSession({ headers: old })).toBeNull();
    await expect(auth.api.resetPassword({ body })).rejects.toMatchObject({ body: { code: "INVALID_TOKEN" } });
    const { cookies } = await signIn(credentials, headers);
    const cookie = cookies.map((value) => value.split(";")[0]).join("; ");
    const session = await auth.api.getSession({ headers: { cookie } });
    expect(session?.user.id).toBe(login.id);
    for (const link of links) {
        const context = await resolveChurchContext(sessionActor(session!.user, session!.session.id), { id: link.churchId });
        expect(context.link).toMatchObject({ id: link.id, personId: login.personId });
    }
});
