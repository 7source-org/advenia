import { downloadUpload } from "@/features/uploads/service";
import { apiHandler } from "@/lib/api/handler";
import { fileResponse } from "@/lib/api/download";

/** Streams the file from the private bucket, as an attachment. */
export const GET = apiHandler<{ id: string }>({ route: "/api/v1/uploads/[id]/download" }, async (_request, { actor, params }) =>
    fileResponse(await downloadUpload(actor, params.id)),
);
