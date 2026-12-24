import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { logger } from "@/lib/logger";

// Many people serving in a Ministry ("Person 001"…, with a phone) and many leading it ("Leader 001"…, each with a login),
// straight to the database: through the API each leader would take a sign-up, an Invitation and its e-mail.
const [, , churchId, ministryId, people = "0", leaders = "0"] = process.argv;
if (!churchId || !ministryId) throw new Error("A test Church id and a Ministry id are required");

const numbered = (label: string, count: string) =>
    Array.from({ length: Number(count) }, (_, index) => {
        const number = String(index + 1).padStart(3, "0");
        return { name: `${label} ${number}`, number, personId: randomUUID(), linkId: randomUUID(), userId: randomUUID() };
    });

async function fill() {
    const serving = numbered("Person", people);
    const leading = numbered("Leader", leaders);
    const link = ({ linkId, personId }: { linkId: string; personId: string }) => ({ id: linkId, personId, churchId: churchId! });
    const mark = ({ linkId }: { linkId: string }) => ({ ministryId: ministryId!, linkId });
    await db.$transaction([
        db.user.createMany({
            data: leading.map(({ userId, name }) => ({ id: userId, name, email: `leader-${userId}@example.com`, emailVerified: true })),
        }),
        db.person.createMany({ data: serving.map(({ personId, name, number }) => ({ id: personId, name, phone: `+254712000${number}` })) }),
        db.person.createMany({ data: leading.map(({ personId, userId }) => ({ id: personId, userId })) }),
        db.link.createMany({ data: [...serving, ...leading].map(link) }),
        db.ministryPerson.createMany({ data: serving.map(mark) }),
        db.ministryLeader.createMany({ data: leading.map(mark) }),
    ]);
}

fill()
    .finally(() => db.$disconnect())
    .catch((error: unknown) => {
        logger.error({ err: error }, "filling the test Ministry failed");
        process.exitCode = 1;
    });
