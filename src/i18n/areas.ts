import type messages from "../../messages/en.json";

export type Namespace = keyof typeof messages;

/**
 * The messages the browser receives. Each page or layout, named by its file in `src/app/`, adds the namespaces that its Client
 * Components use and that the layouts above it do not give yet. What the server renders needs none: it reads the whole
 * catalog. `tests/architecture/area-messages.test.ts` says what is missing here, and what is no longer used.
 */
export const areaNamespaces = {
    layout: ["Common", "Errors"],
    // What cannot be loaded there is told by `ActionFailure`
    "api-docs/page": ["UnsavedChanges"],
    "(app)/layout": [
        "UnsavedChanges",
        "Validation",
        "AuthErrors",
        "Nav",
        "UserMenu",
        "Theme",
        "Language",
        "ChurchSwitcher",
        "Notifications",
        "Swaps",
        "Reports",
        "ChurchExport",
        "AssistantChat",
        "AssistantConfirmations",
        "AssistantTasks",
    ],
    "(app)/[church]/layout": ["ChurchBanner"],
    "(app)/[church]/page": ["ChurchHome", "Schedules", "Services", "Privacy", "Consent", "Unavailability"],
    "(app)/[church]/assistant/page": [
        "DataTable",
        "FileUpload",
        "Assistant",
        "AssistantSafeguards",
        "AssistantRetention",
        "AssistantBudget",
        "AssistantPolicies",
        "AssistantGroups",
        "Knowledge",
    ],
    "(app)/[church]/assistant/usage/page": ["DataTable", "AssistantUsage"],
    "(app)/[church]/audit-log/page": ["DataTable", "AuditLog"],
    "(app)/[church]/delivery-log/page": ["DataTable", "DeliveryLog"],
    "(app)/[church]/knowledge/page": ["DataTable", "FileUpload", "Knowledge"],
    "(app)/[church]/ministries/page": ["DataTable", "Ministries"],
    "(app)/[church]/ministries/[ministryId]/page": ["DataTable", "FileUpload", "PhotoField", "People", "Positions", "Ministries"],
    "(app)/[church]/people/page": [
        "DataTable",
        "FileUpload",
        "PhotoField",
        "People",
        "Ministries",
        "Consent",
        "PrivacyExport",
        "Unavailability",
        "WhatsAppAuthorization",
    ],
    "(app)/[church]/people/[personId]/export/page": ["PrivacyExport"],
    "(app)/[church]/privacy-notice/page": ["DataTable", "PrivacyNotice", "RichTextEditor"],
    "(app)/[church]/reports/frequency/page": ["DataTable", "Positions"],
    "(app)/[church]/reports/participation/page": ["DataTable", "People", "Schedules"],
    "(app)/[church]/reports/swaps/page": ["DataTable", "People", "Positions", "Schedules", "Services"],
    "(app)/[church]/schedules/page": ["DataTable", "Schedules", "NoticeBoard", "Services", "Unavailability"],
    "(app)/[church]/schedules/[serviceId]/[ministryId]/page": ["Schedules", "Services", "Unavailability"],
    "(app)/[church]/services/page": ["DataTable", "Positions", "Schedules", "Services"],
    "(app)/[church]/settings/page": ["DataTable", "AuditLog", "Churches", "ChurchSettings", "Privacy", "Consent", "WhatsApp"],
    "(app)/[church]/swaps/page": ["DataTable", "Schedules", "Services", "Unavailability"],
    "(app)/[church]/webhooks/page": ["DataTable", "Webhooks"],
    "(app)/[church]/webhooks/[id]/page": ["DataTable", "Webhooks"],
    "(app)/api-keys/page": ["DataTable", "ApiKeys"],
    "(app)/audit-log/page": ["DataTable", "AuditLog"],
    "(app)/churches/page": ["DataTable", "FileUpload", "Churches", "WhatsApp"],
    "(app)/churches/ai/page": ["AI", "Assistant", "AssistantSafeguards", "AssistantRetention", "AssistantBudget"],
    "(app)/churches/ai/usage/page": ["DataTable", "AssistantUsage"],
    "(app)/churches/whatsapp-settings/page": ["DataTable", "WhatsApp"],
    "(app)/settings/page": ["FileUpload", "PhotoField", "Settings", "Unavailability", "WhatsApp"],
    "(app)/settings/assistant/page": [
        "DataTable",
        "Assistant",
        "AssistantSafeguards",
        "AssistantRetention",
        "AssistantBudget",
        "Knowledge",
    ],
    "(app)/settings/churches/page": ["DataTable", "Consent", "MyChurches"],
    "(app)/settings/churches/[churchId]/page": ["Consent", "PrivacyExport", "ConsentManagement", "MyChurches", "WhatsAppAuthorization"],
    "(app)/settings/export/page": ["PrivacyExport"],
    "(app)/users/page": ["Users", "DataTable"],
    "(auth)/layout": ["UnsavedChanges", "Theme", "Language"],
    "(auth)/(signed-out)/sign-up/page": ["Validation", "AuthErrors", "SignUp", "NewPassword"],
    "(auth)/(signed-out)/two-factor/page": ["AuthErrors", "TwoFactor"],
    "(auth)/consent-management/[token]/page": ["Consent", "ConsentManagement", "MyChurches", "WhatsAppAuthorization"],
    "(auth)/consent-management/[token]/data/page": ["PrivacyExport"],
    "(auth)/consent/[token]/page": ["Consent", "WhatsAppAuthorization"],
    "(auth)/forgot-password/page": ["Validation", "AuthErrors", "ForgotPassword"],
    "(auth)/invitation/[token]/page": ["Validation", "AuthErrors", "NewPassword", "Invitation"],
    "(auth)/reset-password/page": ["Validation", "AuthErrors", "NewPassword", "ResetPassword"],
    "(auth)/respond/[token]/page": ["ResponseLink"],
    "(auth)/sign-in/page": ["Validation", "AuthErrors", "SignIn"],
    "(auth)/stop-reminders/[token]/page": ["StopReminders"],
    "(auth)/whatsapp-opt-out/[token]/page": ["WhatsAppOptOut"],
    "(public)/layout": ["UnsavedChanges", "Theme", "Language"],
} as const satisfies Record<string, readonly Namespace[]>;

export type Area = keyof typeof areaNamespaces;

/** The namespaces around a file of `src/app/`, named without its extension: its own and those of the layouts above it. */
export function namespacesAround(file: string): Namespace[] {
    const around = Object.entries<readonly Namespace[]>(areaNamespaces).filter(
        ([area]) => area === file || (area.endsWith("layout") && file.startsWith(area.slice(0, -"layout".length))),
    );
    return [...new Set(around.flatMap(([, namespaces]) => namespaces))];
}
