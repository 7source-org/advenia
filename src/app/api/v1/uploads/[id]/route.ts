import { NextResponse } from "next/server";
import { deleteUpload, getUpload } from "@/features/uploads/service";
import { apiHandler } from "@/lib/api/handler";

type Params = { id: string };

export const GET = apiHandler<Params>({ route: "/api/v1/uploads/[id]" }, async (_request, { actor, params }) =>
    NextResponse.json(await getUpload(actor, params.id)),
);

export const DELETE = apiHandler<Params>({ route: "/api/v1/uploads/[id]" }, async (_request, { actor, params }) => {
    await deleteUpload(actor, params.id);
    return new NextResponse(null, { status: 204 });
});
