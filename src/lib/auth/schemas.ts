import type { useTranslations } from "next-intl";
import { z } from "zod";

// Account forms (sign-in, sign-up, passwords). Schemas receive the translator of the "Validation" namespace so error messages come out in the
// user's language — on the client (useTranslations) and on the server (getTranslations) alike.
type ValidationT = ReturnType<typeof useTranslations<"Validation">>;

export const PASSWORD_MIN_LENGTH = 8;
/** Same limit as Better Auth's own (`maxPasswordLength`). */
export const PASSWORD_MAX_LENGTH = 128;

export const signInSchema = (t: ValidationT) =>
    z.object({
        email: z.email(t("emailInvalid")),
        password: z.string().min(1, t("passwordRequired")),
    });

export const signUpSchema = (t: ValidationT) =>
    z
        .object({
            name: z.string().trim().min(2, t("nameRequired")),
            email: z.email(t("emailInvalid")),
            password: z.string().min(PASSWORD_MIN_LENGTH, t("passwordMin", { min: PASSWORD_MIN_LENGTH })),
            confirmPassword: z.string(),
        })
        .refine((data) => data.password === data.confirmPassword, {
            message: t("passwordsMismatch"),
            path: ["confirmPassword"],
        });

/** A password being chosen (sign-up aside): the rules of every form that sets one, and of the services behind them. */
export const newPassword = (t: ValidationT) =>
    z
        .string()
        .min(PASSWORD_MIN_LENGTH, t("passwordMin", { min: PASSWORD_MIN_LENGTH }))
        .max(PASSWORD_MAX_LENGTH, t("passwordMax", { max: PASSWORD_MAX_LENGTH }));

export const forgotPasswordSchema = (t: ValidationT) => z.object({ email: z.email(t("emailInvalid")) });

/** Reset / invite: choose a password */
export const newPasswordSchema = (t: ValidationT) =>
    z
        .object({ password: newPassword(t), confirmPassword: z.string() })
        .refine((data) => data.password === data.confirmPassword, { message: t("passwordsMismatch"), path: ["confirmPassword"] });

/** Changing a password for the same one would change nothing, and sign the other devices out. */
export const differentPassword = (
    t: ValidationT,
): [check: (data: { currentPassword: string; newPassword: string }) => boolean, error: { message: string; path: string[] }] => [
    (data) => data.newPassword !== data.currentPassword,
    { message: t("passwordReused"), path: ["newPassword"] },
];

/** Settings: change the password while signed in */
export const changePasswordSchema = (t: ValidationT) =>
    z
        .object({ currentPassword: z.string().min(1, t("passwordRequired")), newPassword: newPassword(t), confirmPassword: z.string() })
        .refine((data) => data.newPassword === data.confirmPassword, { message: t("passwordsMismatch"), path: ["confirmPassword"] })
        .refine(...differentPassword(t));

export type ForgotPasswordInput = z.infer<ReturnType<typeof forgotPasswordSchema>>;
export type NewPasswordInput = z.infer<ReturnType<typeof newPasswordSchema>>;
export type ChangePasswordInput = z.infer<ReturnType<typeof changePasswordSchema>>;
export type SignInInput = z.infer<ReturnType<typeof signInSchema>>;
export type SignUpInput = z.infer<ReturnType<typeof signUpSchema>>;
