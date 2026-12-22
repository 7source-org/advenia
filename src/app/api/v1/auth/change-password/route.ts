import { getTranslations } from "next-intl/server";
import { passwordChangeSchema } from "@/features/password-auth/schemas";
import { changePassword } from "@/features/password-auth/service";
import { apiHandler } from "@/lib/api/handler";
import { passwordBody, passwordResponse } from "../password";

export const POST = apiHandler(
    { route: "/api/v1/auth/change-password", sessionOnly: true, idempotency: false },
    async (request, { actor }) => {
        const input = passwordChangeSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(
            await passwordBody(request),
        );
        return passwordResponse(await changePassword(actor, input, request.headers), 200);
    },
);
