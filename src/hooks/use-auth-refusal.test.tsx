import { renderHook } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { expect, it } from "vitest";
import en from "../../messages/en.json";
import { useAuthRefusal } from "./use-auth-refusal";

const wrapper = ({ children }: { children: ReactNode }) => (
    <NextIntlClientProvider locale="en" timeZone="UTC" messages={en}>
        {children}
    </NextIntlClientProvider>
);
const refusal = (error: Parameters<ReturnType<typeof useAuthRefusal>>[0]) => renderHook(useAuthRefusal, { wrapper }).result.current(error);

it.each([
    ["a limit that says how long is left", { status: 429, retryAfter: 1 }, "Too many attempts. Try again in 1 second."],
    ["a limit that does not", { status: 429 }, "Too many attempts, try again shortly"],
    ["a locked account", { status: 429, code: "ACCOUNT_TEMPORARILY_LOCKED" }, "Too many wrong codes. Wait 15 minutes and try again."],
    ["an e-mail in use, by either code", { code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL" }, "An account with this email already exists"],
    ["a code we don't know", { status: 400, code: "NEW_IN_BETTER_AUTH" }, "Internal error, please try again later"],
])("%s", (_case, error, text) => {
    expect(refusal(error)).toMatchObject({ ok: false, error: text });
});
