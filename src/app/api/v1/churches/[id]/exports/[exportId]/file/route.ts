import { downloadChurchExport } from "@/features/church-transfer/service";
import { resolveChurchContext } from "@/features/churches/service";
import { fileResponse } from "@/lib/api/download";
import { apiHandler } from "@/lib/api/handler";

export const GET = apiHandler<{ id: string; exportId: string }>(
    { route: "/api/v1/churches/[id]/exports/[exportId]/file", sessionOnly: true },
    async (_request, { actor, params }) => {
        const context = await resolveChurchContext(actor, { id: params.id });
        return fileResponse(await downloadChurchExport(context, params.exportId));
    },
);
