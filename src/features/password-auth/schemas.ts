import { z } from "zod";
import { differentPassword, newPassword, PASSWORD_MAX_LENGTH, signInSchema as webSignInSchema } from "@/lib/auth/schemas";

type ValidationT = Parameters<typeof webSignInSchema>[0];

export const signInSchema = (t: ValidationT) => {
    const input = webSignInSchema(t);
    return input.extend({ password: input.shape.password.max(PASSWORD_MAX_LENGTH, t("passwordMax", { max: PASSWORD_MAX_LENGTH })) });
};

export const registrationSchema = (t: ValidationT) =>
    webSignInSchema(t).extend({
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

export const secondFactorSchema = (t: ValidationT) =>
    z.object({
        method: z.enum(["totp", "backupCode"]),
        code: z
            .string()
            .trim()
            .min(1, t("required"))
            .max(64, t("maxLength", { max: 64 })),
        trustDevice: z.boolean().optional(),
    });
export type SecondFactor = z.infer<ReturnType<typeof secondFactorSchema>>;
export const secondFactorOutcome = z.object({ status: z.literal("authenticated") }).meta({ id: "SecondFactorOutcome" });

export const passwordChangeSchema = (t: ValidationT) =>
    z.object({ currentPassword: signInSchema(t).shape.password, newPassword: newPassword(t) }).refine(...differentPassword(t));
export type PasswordChange = z.infer<ReturnType<typeof passwordChangeSchema>>;
export const passwordChanged = z.object({ status: z.literal("authenticated") }).meta({ id: "PasswordChangeOutcome" });
