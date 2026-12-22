import { z } from "zod";
import { newPassword, signInSchema } from "@/lib/auth/schemas";

export { signInSchema };

export const registrationSchema = (t: Parameters<typeof signInSchema>[0]) =>
    signInSchema(t).extend({
        name: z.string().trim().min(2, t("nameRequired")),
        password: newPassword(t),
    });

export const registrationOutcome = z
    .object({ status: z.enum(["authenticated", "verificationRequired"]) })
    .meta({ id: "RegistrationOutcome" });
export const signInOutcome = registrationOutcome
    .extend({
        status: registrationOutcome.shape.status.or(z.literal("secondFactorRequired")),
    })
    .meta({ id: "PasswordSignInOutcome" });

export type Registration = z.infer<ReturnType<typeof registrationSchema>>;
export type PasswordResult = { outcome: z.infer<typeof signInOutcome>; cookies: string[] };
