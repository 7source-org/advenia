import { NextResponse } from "next/server";
import { exportAccountData } from "@/features/account/service";
import { apiHandler } from "@/lib/api/handler";

// Heavy (reads everything about the user): a few per minute is plenty
export const GET = apiHandler({ route: "/api/v1/me/export", rateLimit: { points: 5, duration: 60 } }, async (_request, { actor }) => {
    const data = await exportAccountData(actor);
    const date = data.exportedAt.toISOString().slice(0, 10);
    return NextResponse.json(data, {
        headers: { "Content-Disposition": `attachment; filename="my-data-${date}.json"`, "Cache-Control": "no-store" },
    });
});
