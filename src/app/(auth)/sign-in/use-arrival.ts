import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { useAuthRefusal } from "@/hooks/use-auth-refusal";
import { withCallbackUrl } from "@/lib/auth/redirect";
import { useCallbackUrl } from "../use-callback-url";

/** Better Auth's codes for a confirmation link that does not work (src/lib/auth/index.ts sends those links back here). */
const CONFIRMATION = {
    TOKEN_EXPIRED: "confirmationExpired",
    INVALID_TOKEN: "confirmationInvalid",
    USER_NOT_FOUND: "confirmationInvalid",
} as const;

/** Refusals whose text is in `AuthErrors`: a second step that ended, and a deactivated account at a provider */
const REFUSED = ["INVALID_TWO_FACTOR_COOKIE", "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE", "BANNED_USER"];

/**
 * Why the person was sent to this page, from the `error` in its address: a provider, a confirmation link or the second step
 * of the sign-in. The code leaves the address at once, so that a reload says nothing old; `forget` is for the next attempt.
 */
export function useArrival() {
    const t = useTranslations("SignIn");
    const authRefusal = useAuthRefusal();
    const router = useRouter();
    const callbackUrl = useCallbackUrl();
    const inAddress = useSearchParams().get("error");
    const [code, setCode] = useState(inAddress);
    if (inAddress && inAddress !== code) setCode(inAddress);
    useEffect(() => {
        if (inAddress) router.replace(withCallbackUrl("/sign-in", callbackUrl), { scroll: false });
    }, [inAddress, callbackUrl, router]);

    function failure() {
        // `access_denied`: the person changed their mind at the provider, which is no failure
        if (!code || code === "access_denied") return undefined;
        if (Object.hasOwn(CONFIRMATION, code)) return { error: t(CONFIRMATION[code as keyof typeof CONFIRMATION]) };
        if (REFUSED.includes(code)) return authRefusal({ code });
        return { error: code === "signup_disabled" ? t("socialNoAccount") : t("socialFailed") };
    }
    return { failure: failure(), forget: () => setCode(null) };
}
