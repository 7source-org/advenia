// A Church paired with a stubbed EvolutionAPI server. Test files that use it must mock the outbound transport with
// `vi.mock("@/lib/webhooks/http", { spy: true })` and reset `requestOutbound` before each test.
import { vi } from "vitest";
import { reconcileEvolutionDelivery } from "@/features/notifications/evolution-delivery";
import { deliveryLogQuery } from "@/features/notifications/schemas";
import { listDeliveryLog } from "@/features/notifications/service";
import { getChurchWhatsAppSettings, updateChurchWhatsAppSettings, updateEvolutionSettings } from "@/features/whatsapp/service";
import { requestOutbound } from "@/lib/webhooks/http";
import { instanceAdministrator } from "./factories";
import { churchWithTwoMinistries } from "./notifications";

export const evolutionInstanceId = "sender-instance";

export function acceptedByProvider(id: string) {
    return { status: 201, body: JSON.stringify({ key: { id, fromMe: true }, instanceId: evolutionInstanceId, status: "PENDING" }) };
}

/** `churchWithTwoMinistries`, with EvolutionAPI enabled, selected and connected; `messages` collects every text sent. */
export async function connectedChurch(options: Parameters<typeof churchWithTwoMinistries>[0] = {}) {
    const state = await churchWithTwoMinistries(options);
    const { actor } = await instanceAdministrator();
    const instance = `advenia-${state.church.id}`;
    const messages: { id: string; number: string; text: string }[] = [];
    let token = "";
    let send = (id: string) => Promise.resolve(acceptedByProvider(id));
    vi.mocked(requestOutbound).mockImplementation(async (url, options) => {
        if (url.pathname.startsWith("/instance/connectionState/")) {
            return { status: 200, body: JSON.stringify({ instance: { instanceName: instance, state: "open" } }) };
        }
        if (url.pathname === `/webhook/set/${instance}`) {
            const { webhook } = JSON.parse(options.body!);
            token = webhook.headers["x-advenia-evolution-token"];
            return { status: 201, body: "{}" };
        }
        if (url.pathname === `/message/sendText/${instance}`) {
            const { number, text } = JSON.parse(options.body!);
            const id = `outbound-${messages.length + 1}`;
            messages.push({ id, number, text });
            return send(id);
        }
        throw Error("Unexpected EvolutionAPI request");
    });
    await updateEvolutionSettings(actor, { enabled: true, serverUrl: "https://whatsapp.example.com", apiKey: "test-key" });
    await updateChurchWhatsAppSettings(state.context, { provider: "evolution" });
    await getChurchWhatsAppSettings(state.context);
    return {
        ...state,
        instanceAdministrator: actor,
        messages,
        sendWith(handler: typeof send) {
            send = handler;
        },
        receipt: (keyId: string, status: string, authorization = token) =>
            reconcileEvolutionDelivery(authorization, {
                instance,
                event: "messages.update",
                data: { keyId, status, instanceId: evolutionInstanceId, fromMe: true },
            }),
        outbound: (id: string, text: string) =>
            reconcileEvolutionDelivery(token, {
                instance,
                event: "send.message",
                data: { key: { id, fromMe: true }, instanceId: evolutionInstanceId, message: { conversation: text } },
            }),
        log: async () => (await listDeliveryLog(state.context, deliveryLogQuery.parse({}))).data,
    };
}

export type ConnectedChurch = Awaited<ReturnType<typeof connectedChurch>>;
