import { NextResponse } from "next/server";
import { removeAvatar, setAvatar } from "@/features/avatars/service";
import { apiHandler } from "@/lib/api/handler";

export const POST = apiHandler({ route: "/api/v1/me/avatar", rateLimit: { points: 10, duration: 60 } }, async (request, { actor }) => {
    // Not multipart → no file → FILE_REQUIRED (400)
    const form = await request.formData().catch(() => null);
    return NextResponse.json(await setAvatar(actor, form?.get("file") ?? null));
});

export const DELETE = apiHandler({ route: "/api/v1/me/avatar" }, async (_request, { actor }) => {
    await removeAvatar(actor);
    return new NextResponse(null, { status: 204 });
});
