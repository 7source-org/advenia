import { welcomePhrasesQuery, welcomePhrasesSchema } from "@/features/welcome-phrases/schemas";
import { ErrorResponseSchema, registry } from "@/lib/openapi";

const error = (description: string) => ({ description, content: { "application/json": { schema: ErrorResponseSchema } } });

registry.registerPath({
    method: "get",
    path: "/api/v1/welcome-phrases",
    tags: ["Welcome phrases"],
    summary: "The Welcome phrases of the moment",
    description: `Public, no authentication. The Welcome phrase of each subject at this moment: a short phrase in Advenia's
voice, its emoji and a Bible verse with its reference. Everyone gets the same ones in the same part of the same day, and the
web shows the same. The parts begin at 05:00, 12:00 and 18:00 of the time zone; the Sabbath runs from Friday 18:00 to
Saturday 18:00. Keep the answer until \`validUntil\` instead of asking on every screen. A screen left open keeps its phrase.

Send the language and the time zone you display. Without them, the caller's preferences apply, then the language the
device asks for (\`Accept-Language\`), then the Instance's defaults. Unlike the rest of the API, the answer is content, in that
language.

Show the reference with the translation, as in "Mateus 11:28 (ARA)", and hide the emoji from screen readers.

**The subject of each screen**

| Subject | Screens |
| --- | --- |
| \`home\` | Church Home; a login without a Church |
| \`access\` | Sign-in, sign-up, forgot and reset password, two-factor |
| \`schedules\` | Schedules, one Schedule, the Unified Schedule; a Response link, with the thanks right after confirming; the page of a WhatsApp button, for a reminder before a Service in which every Assignment was confirmed when the message was written |
| \`services\` | Services and their weekly series |
| \`ministries\` | Ministries; one Ministry with its Positions |
| \`people\` | People of a Church, users, the Instance's Churches |
| \`swaps\` | Swaps and Handovers; the page of a WhatsApp button, for an accepted Swap or Handover |
| \`administration\` | Reports, the person's own Assignment history and settings, Church settings, WhatsApp providers, the editor of the Privacy notice, the Delivery log, audit logs, API keys, webhooks |

**Screens without a phrase**

Nothing that asks for an answer, brings bad news or is about Consent or an export of personal data shows one:

- Consent and its management, and Church Home while it asks the person for Consent;
- the Invitation;
- a Privacy notice, public or inside the app, for whoever only reads it;
- My Churches: the list and each Church's page;
- the exports of personal data, one's own and a Person's;
- a Response link before confirming, opened when already confirmed, after declining, or that no longer applies;
- the page of a WhatsApp button in any other case than the two above;
- stopping reminders or WhatsApp messages;
- invalid links, not-found and error pages, and the API documentation.

A dialog never adds one of its own.`,
    security: [],
    request: { query: welcomePhrasesQuery },
    responses: {
        200: { description: "One phrase for each subject", content: { "application/json": { schema: welcomePhrasesSchema } } },
        400: error("An unsupported language or an unknown time zone"),
        401: error("An API key that isn't valid"),
        429: error("Rate limit exceeded"),
    },
});
