import { getTranslations } from "next-intl/server";
import { registrationSchema } from "@/features/password-auth/schemas";
import { register } from "@/features/password-auth/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
import { passwordBody, passwordResponse } from "../password";

export const POST = apiHandler(
    { route: "/api/v1/auth/sign-up", auth: false, sessionOnly: true, idempotency: false },
    async (request, { actor }) => {
        publicCaller(request, actor);
        const input = registrationSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(
            await passwordBody(request),
        );
        return passwordResponse(await register(input, request.headers), 201);
    },
);
