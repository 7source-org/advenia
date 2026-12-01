import { describe, expect, it } from "vitest";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listChurchAuditLogs } from "@/features/audit/service";
import { resolveChurchContext } from "@/features/churches/service";
import { addFromMinistryCatalog, createMinistry, nameMinistryLeader } from "@/features/ministries/service";
import { administeredChurch, instanceAdministrator, linkLogin, ministryRow, regularLogin } from "@/test/db/factories";
import { createPositionSchema, listPositionsQuery } from "./schemas";
import { archivePosition, createPosition, getPosition, listPositions, updatePosition } from "./service";

const query = listPositionsQuery.parse({});
const keyboard = { name: "Keyboard", defaultCoverage: 2 };
const positionInput = createPositionSchema(((key: string) => key) as never);

describe("Ministry Positions", () => {
    it("offers an implicit Position for Ministries created directly, from the catalogue or by the administrator", async () => {
        const { church, context } = await administeredChurch();
        const existing = await ministryRow(church, "Existing");
        const created = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const [catalogued] = await addFromMinistryCatalog(context, { keys: ["welcome"] });

        for (const ministry of [existing, created, catalogued]) {
            const positions = await listPositions(context, ministry.id, query);
            expect(positions.data).toEqual([expect.objectContaining({ implicit: true, name: null, defaultCoverage: 1 })]);
        }
    });

    it("replaces the implicit choice, keeps archived history and allows reuse of the name", async () => {
        const { context } = await administeredChurch();
        const ministry = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const [implicit] = (await listPositions(context, ministry.id, query)).data;
        const position = await createPosition(context, ministry.id, keyboard);
        expect((await listPositions(context, ministry.id, query)).data).toEqual([position]);

        await expect(createPosition(context, ministry.id, positionInput.parse({ ...keyboard, name: "  KEYBOARD " }))).rejects.toMatchObject(
            {
                code: "POSITION_NAME_TAKEN",
            },
        );
        const updated = await updatePosition(context, ministry.id, position.id, { defaultCoverage: 4 }, position.updatedAt);
        expect(updated.defaultCoverage).toBe(4);
        await expect(updatePosition(context, ministry.id, position.id, { name: "Keys" }, position.updatedAt)).rejects.toMatchObject({
            status: 412,
        });
        await expect(archivePosition(context, ministry.id, position.id, position.updatedAt)).rejects.toMatchObject({ status: 412 });

        const archived = await archivePosition(context, ministry.id, position.id, updated.updatedAt);
        expect(archived.archivedAt).toBeInstanceOf(Date);
        expect(await getPosition(context, ministry.id, position.id)).toEqual(archived);
        expect((await listPositions(context, ministry.id, query)).data).toEqual([implicit]);
        const replacement = await createPosition(context, ministry.id, keyboard);
        expect(replacement.id).not.toBe(position.id);

        expect(positionInput.safeParse({ name: "Keys", defaultCoverage: 0 }).success).toBe(false);
        expect(positionInput.safeParse({ name: "Keys", defaultCoverage: 1.5 }).success).toBe(false);

        const audit = await listChurchAuditLogs(context, listAuditLogsQuery.parse({}));
        expect(
            audit.data
                .filter(({ entityId }) => entityId === position.id)
                .map(({ action }) => action)
                .sort(),
        ).toEqual(["position.archive", "position.create", "position.update"]);
    });

    it("compares names with Unicode case folding and sorts choices by coverage", async () => {
        const { context } = await administeredChurch();
        const ministry = await createMinistry(context, { name: "Music", icon: "users", description: null });
        await createPosition(context, ministry.id, { name: "ΟΣ", defaultCoverage: 2 });
        await expect(createPosition(context, ministry.id, { name: "οσ", defaultCoverage: 3 })).rejects.toMatchObject({
            code: "POSITION_NAME_TAKEN",
        });
        await createPosition(context, ministry.id, { name: "Keys", defaultCoverage: 4 });
        const result = await listPositions(context, ministry.id, listPositionsQuery.parse({ sort: "defaultCoverage:desc" }));
        expect(result.data.map(({ defaultCoverage }) => defaultCoverage)).toEqual([4, 2]);
    });

    it("allows a Ministry's own leaders and its Church administrators to manage Positions", async () => {
        const { church, context } = await administeredChurch();
        const music = await createMinistry(context, { name: "Music", icon: "users", description: null });
        const sound = await createMinistry(context, { name: "Sound", icon: "users", description: null });
        const leader = await regularLogin();
        await linkLogin(leader.login, church);
        await nameMinistryLeader(context, music.id, { personId: leader.login.personId });
        const leadership = await resolveChurchContext(leader.actor, { id: church.id });
        const position = await createPosition(leadership, music.id, keyboard);
        const other = await createPosition(context, sound.id, keyboard);
        await expect(createPosition(leadership, sound.id, keyboard)).rejects.toMatchObject({ status: 403 });
        await expect(updatePosition(leadership, sound.id, other.id, { name: "Keys" })).rejects.toMatchObject({ status: 403 });
        await expect(archivePosition(leadership, sound.id, other.id)).rejects.toMatchObject({ status: 403 });
        await expect(getPosition(leadership, music.id, other.id)).rejects.toMatchObject({ status: 404 });

        const instance = await instanceAdministrator();
        const readOnly = await resolveChurchContext(instance.actor, { id: church.id });
        expect(await getPosition(readOnly, music.id, position.id)).toEqual(position);
        await expect(archivePosition(readOnly, music.id, position.id)).rejects.toMatchObject({ status: 403 });
        const unrelated = await administeredChurch();
        await expect(listPositions(unrelated.context, music.id, query)).rejects.toMatchObject({ status: 404 });
    });
});
