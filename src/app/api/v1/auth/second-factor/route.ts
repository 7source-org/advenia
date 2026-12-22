import { getTranslations } from "next-intl/server";
import { secondFactorSchema } from "@/features/password-auth/schemas";
import { completeSecondFactor } from "@/features/password-auth/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
import { passwordBody, passwordResponse } from "../password";

export const POST = apiHandler(
    { route: "/api/v1/auth/second-factor", auth: false, sessionOnly: true, idempotency: false },
    async (request, { actor }) => {
        publicCaller(request, actor);
        const input = secondFactorSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(
            await passwordBody(request),
        );
        return passwordResponse(await completeSecondFactor(input, request.headers), 200);
    },
);
