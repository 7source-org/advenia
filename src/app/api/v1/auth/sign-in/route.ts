import { getTranslations } from "next-intl/server";
import { signInSchema } from "@/features/password-auth/schemas";
import { signIn } from "@/features/password-auth/service";
import { apiHandler, publicCaller } from "@/lib/api/handler";
import { passwordBody, passwordResponse } from "../password";

export const POST = apiHandler(
    { route: "/api/v1/auth/sign-in", auth: false, sessionOnly: true, idempotency: false },
    async (request, { actor }) => {
        publicCaller(request, actor);
        const input = signInSchema(await getTranslations({ locale: "en", namespace: "Validation" })).parse(await passwordBody(request));
        return passwordResponse(await signIn(input, request.headers), 200);
    },
);
