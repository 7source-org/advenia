import { useSearchParams } from "next/navigation";
import { safeCallbackUrl } from "@/lib/auth/redirect";

/**
 * Where the person was going, from the page's address: a path of this app, or Home. The access pages hand it to one another
 * with `withCallbackUrl`. It never goes into an e-mail: an Invitation's address has its token.
 */
export function useCallbackUrl() {
    const values = useSearchParams().getAll("callbackUrl");
    return safeCallbackUrl(values.length === 1 ? values[0] : null);
}
