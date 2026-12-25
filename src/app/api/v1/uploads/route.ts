import { NextResponse } from "next/server";
import { uploadQuery } from "@/features/uploads/schemas";
import { createUpload } from "@/features/uploads/service";
import { preflightResponse } from "@/lib/api/cors";
import { apiHandler, searchParams } from "@/lib/api/handler";

// Excluded from src/proxy.ts, which would buffer the body and cut it at 10 MB: the file streams straight to
// storage. So CORS is applied here (`cors: true`) and there's no Idempotency-Key (it would read the whole body).

export const OPTIONS = (request: Request) => preflightResponse(request);

export const POST = apiHandler({ route: "/api/v1/uploads", idempotency: false, cors: true }, async (request, { actor }) => {
    const { fileName, purpose } = uploadQuery.parse(searchParams(request));
    const length = request.headers.get("content-length");
    const upload = await createUpload(actor, {
        fileName,
        purpose,
        contentType: request.headers.get("content-type")?.split(";")[0]?.trim() || "application/octet-stream",
        declaredSize: length ? Number(length) : null,
        body: request.body,
        signal: request.signal,
    });
    return NextResponse.json(upload, { status: 201 });
});
