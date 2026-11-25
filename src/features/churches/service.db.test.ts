import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs } from "@/features/audit/service";
import { instanceAdministrator, regularLogin } from "@/test/db/factories";
import { type CreateChurchInput, listChurchesQuery } from "./schemas";
import { createChurch, getChurch, getChurchBySlug, listChurches } from "./service";

const central: CreateChurchInput = {
    name: "IASD Central",
    slug: "iasd-central",
    country: "BR",
    timeZone: "America/Sao_Paulo",
    defaultLanguage: "pt-BR",
};

describe("createChurch", () => {
    it("lets an Instance administrator create a Church with its required settings", async () => {
        const { actor } = await instanceAdministrator();

        const church = await createChurch(actor, central);

        expect(church).toMatchObject({ ...central, active: true });
        await expect(getChurch(actor, church.id)).resolves.toEqual(church);
    });

    it("records the creation in the audit log", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, central);

        const entries = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church." }));
        expect(entries.data).toEqual([
            expect.objectContaining({
                action: "church.create",
                entity: "church",
                entityId: church.id,
                user: expect.objectContaining({ id: actor.userId }),
            }),
        ]);
    });

    it("refuses a slug another Church already has", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, central);

        await expect(createChurch(actor, { ...central, name: "Another" })).rejects.toMatchObject({
            status: 409,
            code: "CHURCH_SLUG_TAKEN",
        });
    });

    it("refuses a malformed or reserved slug even when called without the contract's validation", async () => {
        const { actor } = await instanceAdministrator();

        await expect(createChurch(actor, { ...central, slug: "Bad Slug" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_SLUG_INVALID",
        });
        await expect(createChurch(actor, { ...central, slug: "settings" })).rejects.toMatchObject({
            status: 400,
            code: "CHURCH_SLUG_RESERVED",
        });
    });

    it("is forbidden to anyone but an Instance administrator", async () => {
        const { actor } = await regularLogin();
        await expect(createChurch(actor, central)).rejects.toMatchObject({ status: 403 });
    });
});

describe("listChurches", () => {
    const firstPage = listChurchesQuery.parse({});

    it("lists every Church to an Instance administrator, by name, searchable by name or slug", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, { ...central, name: "Vila Nova", slug: "vila-nova" });
        await createChurch(actor, { ...central, name: "Central", slug: "iasd-central" });
        await createChurch(actor, { ...central, name: "Bairro Alto", slug: "bairro-alto", country: "PT", timeZone: "Europe/Lisbon" });

        const all = await listChurches(actor, firstPage);
        expect(all.data.map((church) => church.name)).toEqual(["Bairro Alto", "Central", "Vila Nova"]);
        expect(all.pagination).toEqual({ page: 1, pageSize: 20, total: 3 });

        const byName = await listChurches(actor, { ...firstPage, search: "nova" });
        expect(byName.data.map((church) => church.slug)).toEqual(["vila-nova"]);
        const bySlug = await listChurches(actor, { ...firstPage, search: "iasd" });
        expect(bySlug.data.map((church) => church.name)).toEqual(["Central"]);
    });

    it("pages and sorts on request", async () => {
        const { actor } = await instanceAdministrator();
        await createChurch(actor, { ...central, name: "A", slug: "church-a", country: "PT", timeZone: "Europe/Lisbon" });
        await createChurch(actor, { ...central, name: "B", slug: "church-b", country: "KE", timeZone: "Africa/Nairobi" });

        const page = await listChurches(actor, { ...firstPage, sort: "country:asc", pageSize: 1, page: 2 });
        expect(page.data.map((church) => church.country)).toEqual(["PT"]);
        expect(page.pagination.total).toBe(2);
    });

    it("shows nothing to a login without any Church", async () => {
        const { actor: admin } = await instanceAdministrator();
        await createChurch(admin, central);
        const { actor } = await regularLogin();

        await expect(listChurches(actor, firstPage)).resolves.toEqual({ data: [], pagination: { page: 1, pageSize: 20, total: 0 } });
    });
});

describe("getChurch and getChurchBySlug", () => {
    it("find a Church for an Instance administrator", async () => {
        const { actor } = await instanceAdministrator();
        const church = await createChurch(actor, central);

        await expect(getChurchBySlug(actor, "iasd-central")).resolves.toEqual(church);
        await expect(getChurch(actor, church.id)).resolves.toEqual(church);
    });

    it("report an unknown Church as not found", async () => {
        const { actor } = await instanceAdministrator();
        await expect(getChurchBySlug(actor, "nowhere")).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(getChurch(actor, "missing")).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
    });

    it("hide a Church from a login not linked to it: not found, never forbidden", async () => {
        const { actor: admin } = await instanceAdministrator();
        const church = await createChurch(admin, central);
        const { actor } = await regularLogin();

        await expect(getChurchBySlug(actor, church.slug)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
        await expect(getChurch(actor, church.id)).rejects.toMatchObject({ status: 404, code: "CHURCH_NOT_FOUND" });
    });
});
