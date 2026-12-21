import { db } from "@/lib/db";

const [, , id, state] = process.argv;
if (!id || (state !== "expired" && state !== "due")) throw new Error("Expected a test session and expiry state");

void db.session
    .update({
        where: { id },
        data: { expiresAt: new Date(Date.now() + (state === "due" ? 3600000 : -60000)) },
    })
    .finally(() => db.$disconnect());
