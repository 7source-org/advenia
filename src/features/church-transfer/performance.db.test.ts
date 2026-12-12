import { randomBytes } from "node:crypto";
import { expect, it, vi } from "vitest";
import type { Prisma } from "@prisma/client";
import { listAuditLogsQuery } from "@/features/audit/schemas";
import { listAuditLogs } from "@/features/audit/service";
import { db } from "@/lib/db";
import { uploadFile } from "@/lib/storage";
import { exportFile, imported } from "@test/db/church-transfer";
import { instanceAdministrator } from "@test/db/factories";
import { largeChurch } from "@test/db/large-church";
import { measured } from "@test/helpers/measured";

// A large Church moves in bounded time and memory: it guards the streaming
// of rows, a page at a time. Photos and file bytes are Buffers, outside the heap it measures.

vi.mock("@/lib/storage", async () => import("@test/helpers/memory-storage"));

const MAX_SECONDS = 120;
const MAX_HEAP_GROWTH_MB = 512;
const PHOTO_BYTES = 150 * 1024;
const PNG_SIGNATURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Gives everyone in the Church a photo of their own, and the Church an audit entry for each Assignment and answer. */
async function withPhotosAndAudit(churchId: string, userId: string) {
    const people = await db.person.findMany({ where: { userId: null, links: { some: { churchId } } }, select: { id: true } });
    for (const { id } of people) {
        await uploadFile({
            key: `person-photos/${id}/1`,
            body: Buffer.concat([PNG_SIGNATURE, randomBytes(PHOTO_BYTES)]),
            contentType: "image/png",
        });
    }
    await db.$executeRaw`UPDATE "person" SET "photoKey" = 'person-photos/' || "id" || '/1' WHERE "userId" IS NULL`;

    const assignments = await db.assignment.findMany({
        where: { schedule: { service: { churchId } } },
        select: { id: true, linkId: true, scheduleId: true, createdAt: true },
    });
    const entries = assignments.flatMap(({ id, linkId, scheduleId, createdAt }): Prisma.AuditLogCreateManyInput[] =>
        ["assignment.add", "assignment.confirm"].map((action) => ({
            ...{ action, userId, churchId, entity: "assignment", entityId: id, createdAt },
            metadata: { scheduleId, linkId },
        })),
    );
    await db.auditLog.createMany({ data: entries });
    return { photos: people.length, auditEntries: entries.length };
}

it("exports and imports a large Church within the time and memory limits", async () => {
    const { church, context, counts } = await largeChurch(2028);
    const added = await withPhotosAndAudit(church.id, context.actor.userId);
    expect(counts.services).toBeGreaterThanOrEqual(156);
    expect(counts.schedules).toBe(counts.services * 6);
    expect(counts.people).toBe(300);
    expect(counts.swaps).toBeGreaterThan(500);
    expect(added.photos).toBe(300);
    expect(added.auditEntries).toBeGreaterThan(20_000);
    const { actor } = await instanceAdministrator();

    const exporting = await measured(() => exportFile(context));
    const file = exporting.result;
    const importing = await measured(() => imported(actor, file, "moved"));

    const measurements = { export: exporting, import: importing };
    const lines = Object.entries(measurements).map(
        ([step, { seconds, heapGrowthMb }]) => `  ${step} ${seconds.toFixed(2).padStart(7)} s ${String(heapGrowthMb).padStart(4)} MB`,
    );
    process.stdout.write(
        `A large Church moved (limits: ${MAX_SECONDS} s, ${MAX_HEAP_GROWTH_MB} MB of heap growth), ${Math.round(file.byteLength / 1024 / 1024)} MB, ${JSON.stringify({ ...counts, ...added })}\n${lines.join("\n")}\n`,
    );

    // The whole Church arrived, so the limits are met by real work
    expect(importing.result.status).toBe("done");
    const churchId = importing.result.churchId!;
    const { data } = await listAuditLogs(actor, listAuditLogsQuery.parse({ action: "church.imported" }));
    expect(data).toMatchObject([{ entityId: churchId, metadata: { counts: { services: counts.services, swapRequests: counts.swaps } } }]);
    const arrived = {
        services: await db.service.count({ where: { churchId } }),
        schedules: await db.schedule.count({ where: { service: { churchId } } }),
        swaps: await db.swapRequest.count({ where: { churchId } }),
        photos: await db.person.count({ where: { photoKey: { not: null }, links: { some: { churchId } } } }),
        auditEntries: await db.auditLog.count({ where: { churchId, imported: true, entity: "assignment" } }),
    };
    expect(arrived).toEqual({
        ...{ services: counts.services, schedules: counts.schedules, swaps: counts.swaps },
        ...{ photos: added.photos, auditEntries: added.auditEntries },
    });

    expect(exporting.seconds + importing.seconds).toBeLessThan(MAX_SECONDS);
    for (const { heapGrowthMb } of Object.values(measurements)) expect(heapGrowthMb).toBeLessThan(MAX_HEAP_GROWTH_MB);
}, 240_000);
