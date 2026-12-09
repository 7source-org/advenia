// The suffix a Meta template button carries after the Instance's fixed action path (META_ACTION_PATH): the button's
// prefix is approved by Meta, the suffix is chosen at send time and proves what the page may show without a login.
import { env } from "@/lib/env";
import { signedIds } from "@/lib/security/signed-id";

const details = signedIds("advenia:whatsapp-action:v1");

/** The grouped details of one WhatsApp delivery: its Notification, as sent to that recipient. */
export const whatsAppDetailsToken = (deliveryId: string) => details.tokenOf(deliveryId);

/** What a button suffix opens: a delivery's grouped details, a Consent request, or a login's own Church page. */
export type WhatsAppActionTarget =
    { type: "details"; deliveryId: string } | { type: "consent"; token: string } | { type: "church"; churchId: string };

const separator = "~";
const appUrl = () => env.NEXT_PUBLIC_APP_URL.replace(/\/+$/, "");

/** The suffix of a page the e-mail copy links to (a Consent request or the login's Church page); null: none fits. */
export function whatsAppActionSuffixOf(url: string): string | null {
    const consent = url.match(/^(.*)\/consent\/([\w.-]+)$/);
    if (consent && consent[1] === appUrl()) return `consent${separator}${consent[2]}`;
    const church = url.match(/^(.*)\/settings\/churches\/([\w-]+)$/);
    if (church && church[1] === appUrl()) return `church${separator}${church[2]}`;
    return null;
}

/** What a suffix opens, or null for a malformed, unknown or altered one. Signatures of Consent tokens are checked where used. */
export function whatsAppActionTargetOf(suffix: string): WhatsAppActionTarget | null {
    if (suffix.length > 2000) return null;
    const [type, value, extra] = suffix.split(separator);
    if (value === undefined) {
        const deliveryId = details.idOf(suffix);
        return deliveryId ? { type: "details", deliveryId } : null;
    }
    if (extra !== undefined || !value || !/^[\w.-]+$/.test(value)) return null;
    if (type === "consent") return { type: "consent", token: value };
    if (type === "church") return { type: "church", churchId: value };
    return null;
}
