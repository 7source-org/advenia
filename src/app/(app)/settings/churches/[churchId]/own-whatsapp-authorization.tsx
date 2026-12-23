"use client";
import { WhatsAppAuthorizationForm, showsWhatsAppAuthorization } from "@/components/privacy/whatsapp-authorization-form";
import type { WhatsAppAuthorization } from "@/features/privacy/schemas";
import { useServerAction } from "@/hooks/use-server-action";
import { authorizeOwnWhatsAppAction } from "../actions";

/** A signed-in adult authorizes or withdraws WhatsApp for their own number in this Church. */
export function OwnWhatsAppAuthorization({
    churchId,
    church,
    initial,
}: {
    churchId: string;
    church: string;
    initial: WhatsAppAuthorization;
}) {
    const call = useServerAction();
    if (!showsWhatsAppAuthorization(initial)) return null;
    return (
        <div className="print-hidden">
            <WhatsAppAuthorizationForm
                church={church}
                name=""
                minor={false}
                initial={initial}
                save={(input) => call(authorizeOwnWhatsAppAction, churchId, input)}
            />
        </div>
    );
}
