import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext, updateChurch } from "@/features/churches/service";
import { ApiError } from "@/lib/api/errors";
import { db } from "@/lib/db";
import { apiKeyActorFor, createChurchRow, instanceAdministrator, linkLogin, regularLogin } from "@test/db/factories";
import { brazilLgpdPtBr } from "./ready-texts/brazil-lgpd.pt-BR";
import { genericEn } from "./ready-texts/generic.en";
import { genericPtBr } from "./ready-texts/generic.pt-BR";
import { NOTICE_TEXT_MAX_LENGTH, listNoticeVersionsQuery } from "./schemas";
import {
    getNoticeDraft,
    getNoticeVersion,
    getPrivacyNotice,
    getPrivacyPage,
    listNoticeVersions,
    noticePublished,
    publishNotice,
    saveNoticeDraft,
} from "./service";

/** A Church and one of its Church administrators, with their Church context. */
async function churchWithAdministrator(overrides: Parameters<typeof createChurchRow>[0] = {}) {
    const church = await createChurchRow(overrides);
    const admin = await regularLogin({ name: "Ana Admin" });
    await linkLogin(admin.login, church, { churchAdministrator: true });
    return { church, admin, context: await resolveChurchContext(admin.actor, { id: church.id }) };
}

/** Sets the Church's Data protection contact, as its administrator does. */
async function setContact(admin: { actor: Parameters<typeof updateChurch>[0] }, church: { id: string }) {
    await updateChurch(admin.actor, church.id, {
        dataProtectionContact: { name: "Secretaria", email: "privacidade@example.com", phone: null },
    });
}

/** A Church with its contact set, ready to publish. */
async function readyChurch(overrides: Parameters<typeof createChurchRow>[0] = {}) {
    const setup = await churchWithAdministrator(overrides);
    await setContact(setup.admin, setup.church);
    return { ...setup, context: await resolveChurchContext(setup.admin.actor, { id: setup.church.id }) };
}

/** Expects the call to fail with this ApiError status and code. */
async function failure(call: Promise<unknown>, status: number, code: string) {
    const error = await call.then(
        () => null,
        (reason: unknown) => reason,
    );
    expect(error).toBeInstanceOf(ApiError);
    expect(error).toMatchObject({ status, code });
}

describe("the Privacy notice's draft", () => {
    it("starts from the LGPD ready text for a Church in Brazil in pt-BR, filled with its name and retention", async () => {
        const { context } = await churchWithAdministrator({ name: "Igreja Central & Cia", country: "BR", defaultLanguage: "pt-BR" });

        const draft = await getNoticeDraft(context);

        expect(draft.defaultLanguage).toBe("pt-BR");
        expect(draft.readyText).toEqual({ id: "brazil-lgpd", version: brazilLgpdPtBr.version });
        expect(draft.retentionMonths).toBe(24);
        expect(draft.nextVersion).toBe(1);
        expect(Object.keys(draft.texts)).toEqual(["pt-BR"]);
        const text = draft.texts["pt-BR"] ?? "";
        expect(text).toContain("Lei Geral de Proteção de Dados");
        expect(text).toContain("Igreja Central &amp; Cia");
        expect(text).toContain("por 24 meses");
        expect(text).toContain("os períodos em que você não pode servir, com um motivo se você der um, apagados depois que passam");
        expect(text).not.toContain("{{");
    });

    it("takes the generic text in the Church's default language elsewhere, and for Brazil in another language", async () => {
        const portugal = await churchWithAdministrator({ name: "Igreja de Lisboa", country: "PT", defaultLanguage: "pt-BR" });
        const brazilInEnglish = await churchWithAdministrator({ name: "Central Church", country: "BR", defaultLanguage: "en" });
        const mexico = await churchWithAdministrator({ name: "Iglesia Central", country: "MX", defaultLanguage: "es-419" });

        const inPortugal = await getNoticeDraft(portugal.context);
        const inEnglish = await getNoticeDraft(brazilInEnglish.context);
        const inSpanish = await getNoticeDraft(mexico.context);

        expect(inPortugal.readyText).toEqual({ id: "generic", version: genericPtBr.version });
        expect(inPortugal.texts["pt-BR"]).toContain("Aviso de privacidade da Igreja de Lisboa");
        expect(inPortugal.texts["pt-BR"]).not.toContain("LGPD");
        expect(inEnglish.readyText).toEqual({ id: "generic", version: genericEn.version });
        expect(Object.keys(inEnglish.texts)).toEqual(["en"]);
        expect(inEnglish.texts.en).toContain("Central Church privacy notice");
        expect(inEnglish.texts.en).toContain("for 24 months");
        expect(inEnglish.texts.en).toContain("the periods when you cannot serve, with a reason if you give one, erased once they are past");
        expect(inPortugal.texts["pt-BR"]).toContain("os períodos em que você não pode servir");
        expect(inSpanish.texts["es-419"]).toContain("Aviso de privacidad de Iglesia Central");
        expect(inSpanish.texts["es-419"]).toContain(
            "los períodos en los que no puedes servir, con un motivo si lo das, borrados cuando pasan",
        );
    });

    it("is created once: later reads return the same draft", async () => {
        const { context } = await churchWithAdministrator();
        const [first, second] = await Promise.all([getNoticeDraft(context), getNoticeDraft(context)]);
        expect(second.updatedAt).toEqual(first.updatedAt);
        expect((await getNoticeDraft(context)).updatedAt).toEqual(first.updatedAt);
    });

    it("is read by the Church's administrators and the Instance administrator only", async () => {
        const { church } = await churchWithAdministrator();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();

        await failure(getNoticeDraft(await resolveChurchContext(member.actor, { id: church.id })), 403, "FORBIDDEN");
        expect((await getNoticeDraft(await resolveChurchContext(instance.actor, { id: church.id }))).nextVersion).toBe(1);
    });

    it("saves each language sent, sanitised, keeping the others and dropping a blank translation", async () => {
        const { context, admin, church } = await churchWithAdministrator({ defaultLanguage: "pt-BR" });
        const before = await getNoticeDraft(context);

        const saved = await saveNoticeDraft(
            context,
            {
                texts: {
                    en: '<h1 style="color:red">Notice</h1><p onclick="x()">Hi <b>there</b> <a href="javascript:alert(1)">bad</a> <a href="https://example.com" target="_blank">good</a></p><img src="x.png"><table><tr><td>cell</td></tr></table><script>alert(1)</script>',
                },
            },
            before.updatedAt,
        );

        expect(saved.texts["pt-BR"]).toBe(before.texts["pt-BR"]);
        expect(saved.texts.en).toBe(
            '<h2>Notice</h2><p>Hi <strong>there</strong> <a>bad</a> <a href="https://example.com">good</a></p>cell',
        );
        expect(saved.updatedAt.getTime()).toBeGreaterThan(before.updatedAt.getTime());
        expect(await getNoticeDraft(context)).toEqual(saved);

        const dropped = await saveNoticeDraft(context, { texts: { en: "<p> </p>" } });
        expect(Object.keys(dropped.texts)).toEqual(["pt-BR"]);

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: church.id, action: "privacyNotice.draft-update", sort: "createdAt:asc" }),
        );
        expect(entries.map(({ user, metadata }) => ({ userId: user?.id, metadata }))).toEqual([
            { userId: admin.login.id, metadata: { languages: ["en"] } },
            { userId: admin.login.id, metadata: { languages: ["en"] } },
        ]);
    });

    it("refuses a text over the length limit, counting text without markup", async () => {
        const { context } = await churchWithAdministrator();
        const atLimit = `<p><strong>${"a".repeat(NOTICE_TEXT_MAX_LENGTH)}</strong></p>`;
        await saveNoticeDraft(context, { texts: { en: atLimit } });

        await failure(
            saveNoticeDraft(context, { texts: { en: `<p>${"a".repeat(NOTICE_TEXT_MAX_LENGTH + 1)}</p>` } }),
            400,
            "NOTICE_TOO_LONG",
        );
        expect((await getNoticeDraft(context)).texts.en).toBe(atLimit);
    });

    it("fails with 412 when the draft changed since the version sent", async () => {
        const { context } = await churchWithAdministrator();
        const { updatedAt } = await getNoticeDraft(context);
        await saveNoticeDraft(context, { texts: { en: "<p>First</p>" } }, updatedAt);

        await failure(saveNoticeDraft(context, { texts: { en: "<p>Second</p>" } }, updatedAt), 412, "STALE_RESOURCE");
        expect((await getNoticeDraft(context)).texts.en).toBe("<p>First</p>");
    });

    it("is written by the Church's administrators only, their API keys included", async () => {
        const { church, admin } = await churchWithAdministrator();
        const instance = await instanceAdministrator();
        const input = { texts: { en: "<p>Hi</p>" } };

        await failure(saveNoticeDraft(await resolveChurchContext(instance.actor, { id: church.id }), input), 403, "FORBIDDEN");
        const viaKey = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
        expect((await saveNoticeDraft(viaKey, input)).texts.en).toBe("<p>Hi</p>");
    });
});

describe("publishing the Privacy notice", () => {
    it("makes the draft version 1, with its date, publisher, texts and the retention the ready text states", async () => {
        const { context, admin, church } = await readyChurch({ defaultLanguage: "pt-BR" });
        const draft = await saveNoticeDraft(context, { texts: { en: "<p>In English</p>" } });
        const before = new Date();

        const version = await publishNotice(context, {});

        expect(version).toMatchObject({
            number: 1,
            publishedBy: { id: admin.login.id, name: "Ana Admin" },
            summary: null,
            texts: draft.texts,
            retentionMonths: 24,
            fromReadyText: true,
        });
        expect(version.publishedAt.getTime()).toBeGreaterThanOrEqual(before.getTime() - 1000);
        // The draft stays as the published text, for the next edit
        expect(await getNoticeDraft(context)).toMatchObject({ texts: draft.texts, nextVersion: 2 });
        expect(await noticePublished(context)).toBe(true);

        const { data: entries } = await listChurchAuditLogs(
            context,
            listAuditLogsQuery.parse({ entityId: church.id, action: "privacyNotice.publish" }),
        );
        expect(entries.map(({ user, metadata }) => ({ userId: user?.id, metadata }))).toEqual([
            { userId: admin.login.id, metadata: { version: 1 } },
        ]);
    });

    it("numbers each publication per Church, never changing a published version", async () => {
        const { context } = await readyChurch();
        const other = await readyChurch();
        const first = await publishNotice(context, {});
        await saveNoticeDraft(context, { texts: { "pt-BR": "<p>Changed</p>" } });

        const [second, third] = await Promise.all([
            publishNotice(context, { summary: "A typo" }),
            publishNotice(context, { summary: "Another" }),
        ]);
        const elsewhere = await publishNotice(other.context, {});

        expect([second.number, third.number].sort()).toEqual([2, 3]);
        expect(elsewhere.number).toBe(1);
        expect((await getNoticeVersion(context, 1)).texts).toEqual(first.texts);
        expect((await getNoticeVersion(context, 2)).texts).toEqual({ "pt-BR": "<p>Changed</p>" });
        // The database itself refuses changing or deleting one
        await expect(
            db.privacyNoticeVersion.updateMany({ where: { churchId: context.church.id }, data: { summary: "x" } }),
        ).rejects.toThrow();
        await expect(db.privacyNoticeVersion.deleteMany({ where: { churchId: context.church.id } })).rejects.toThrow();
    });

    it("keeps no summary on version 1: there is nothing before it to have changed", async () => {
        const { context } = await readyChurch();
        expect((await publishNotice(context, { summary: "First" })).summary).toBeNull();
        expect((await publishNotice(context, { summary: "Second" })).summary).toBe("Second");
    });

    it("needs a text in the Church's default language", async () => {
        const { context } = await readyChurch({ defaultLanguage: "pt-BR" });
        await saveNoticeDraft(context, { texts: { "pt-BR": "", en: "<p>Only English</p>" } });

        await failure(publishNotice(context, {}), 400, "NOTICE_TEXT_REQUIRED");
        expect(await noticePublished(context)).toBe(false);
    });

    it("needs the Data protection contact for version 1", async () => {
        const { context } = await churchWithAdministrator();
        await failure(publishNotice(context, {}), 409, "DATA_PROTECTION_CONTACT_REQUIRED");
        expect(await noticePublished(context)).toBe(false);
    });

    it("is the Church's administrators' only, their API keys included", async () => {
        const { church, admin } = await readyChurch();
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const instance = await instanceAdministrator();

        await failure(publishNotice(await resolveChurchContext(member.actor, { id: church.id }), {}), 403, "FORBIDDEN");
        await failure(publishNotice(await resolveChurchContext(instance.actor, { id: church.id }), {}), 403, "FORBIDDEN");
        const viaKey = await resolveChurchContext(apiKeyActorFor(admin.login), { id: church.id });
        expect((await publishNotice(viaKey, {})).number).toBe(1);
    });
});

describe("the Privacy notice's versions", () => {
    it("lists every version newest first, paginated, and reads one by its number", async () => {
        const { context, church } = await readyChurch();
        await publishNotice(context, {});
        await saveNoticeDraft(context, { texts: { "pt-BR": "<p>Two</p>" } });
        await publishNotice(context, { summary: "Shorter" });
        const instance = await instanceAdministrator();
        const asInstance = await resolveChurchContext(instance.actor, { id: church.id });

        const page = await listNoticeVersions(asInstance, listNoticeVersionsQuery.parse({ pageSize: 1 }));

        expect(page.pagination).toEqual({ page: 1, pageSize: 1, total: 2 });
        expect(page.data.map(({ number, summary }) => ({ number, summary }))).toEqual([{ number: 2, summary: "Shorter" }]);
        expect((await getNoticeVersion(asInstance, 2)).texts).toEqual({ "pt-BR": "<p>Two</p>" });
        await failure(getNoticeVersion(context, 3), 404, "PRIVACY_NOTICE_VERSION_NOT_FOUND");
    });

    it("are read by the Church's administrators and the Instance administrator only", async () => {
        const { context, church } = await readyChurch();
        await publishNotice(context, {});
        const member = await regularLogin();
        await linkLogin(member.login, church);
        const asMember = await resolveChurchContext(member.actor, { id: church.id });

        await failure(listNoticeVersions(asMember, listNoticeVersionsQuery.parse({})), 403, "FORBIDDEN");
        await failure(getNoticeVersion(asMember, 1), 403, "FORBIDDEN");
        expect((await getNoticeVersion(context, 1)).number).toBe(1);
    });
});

describe("the public Privacy notice", () => {
    it("shows the current version in the reader's language, else the default, with the contact", async () => {
        const { context, church } = await readyChurch({ defaultLanguage: "pt-BR" });
        await saveNoticeDraft(context, { texts: { en: "<p>English one</p>" } });
        await publishNotice(context, {});
        await saveNoticeDraft(context, { texts: { en: "<p>English two</p>" } });
        const current = await publishNotice(context, { summary: "English changed" });

        const inEnglish = await getPrivacyNotice(church.id, "en");
        const inSpanish = await getPrivacyNotice(church.id, "es-419");
        const unknown = await getPrivacyNotice(church.id, "xx");

        expect(inEnglish).toMatchObject({
            church: { id: church.id, name: church.name, slug: church.slug },
            version: 2,
            publishedAt: current.publishedAt,
            language: "en",
            languages: ["en", "pt-BR"],
            html: "<p>English two</p>",
            // As the Church wrote it, whatever the language read
            summary: "English changed",
            dataProtectionContact: { name: "Secretaria", email: "privacidade@example.com", phone: null },
        });
        expect(inSpanish).toMatchObject({ language: "pt-BR", html: current.texts["pt-BR"], summary: "English changed" });
        expect(unknown.language).toBe("pt-BR");
    });

    it("is not found before version 1 or for a deleted Church; its page says nothing is published yet", async () => {
        const { context, church } = await readyChurch();

        await failure(getPrivacyNotice(church.id), 404, "PRIVACY_NOTICE_NOT_FOUND");
        expect(await getPrivacyPage({ slug: church.slug })).toMatchObject({ church: { id: church.id }, notice: null });

        await publishNotice(context, {});
        expect((await getPrivacyPage({ slug: church.slug })).notice).toMatchObject({ version: 1, summary: null });

        await db.church.update({ where: { id: church.id }, data: { deletedAt: new Date() } });
        await failure(getPrivacyNotice(church.id), 404, "CHURCH_NOT_FOUND");
        await failure(getPrivacyPage({ slug: church.slug }), 404, "CHURCH_NOT_FOUND");
    });
});
