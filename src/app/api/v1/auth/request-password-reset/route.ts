import { getTranslations } from "next-intl/server";
import { forgotPasswordSchema } from "@/lib/auth/schemas";
import { requestPasswordReset } from "@/features/password-auth/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
import { passwordBody } from "../password";

export const POST = apiHandler(
    { route: "/api/v1/auth/request-password-reset", auth: false, sessionOnly: true, idempotency: false },
    async (request, { actor }) => {
        publicCaller(request, actor);
        const input = forgotPasswordSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(
            await passwordBody(request),
        );
        await requestPasswordReset(input, request.headers);
        return new Response(null, { status: 204 });
    },
);
