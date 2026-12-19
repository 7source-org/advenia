// The assistant's operations and how a Church confirms each one (pure data: the settings form reads it too).
//
// Each tool has its own operation, including each read.
// A Church sets a mode per operation: `auto` (runs at once), `conversation` (the Person approves a summary in the
// conversation), `authenticated` (the Person approves in Advenia, in a secure form, with a signed-in session) or
// `disabled` (never offered). A session-only operation is confirmed in Advenia whatever the Church sets: confirmation
// never grants a permission nor lifts a session rule.

export const confirmationModes = ["auto", "conversation", "authenticated", "disabled"] as const;
export type ConfirmationMode = (typeof confirmationModes)[number];
/** The modes a Person approves in: `conversation` and `authenticated` */
export type ApprovalMode = Extract<ConfirmationMode, "conversation" | "authenticated">;

export const operationGroups = ["read", "personal", "schedules", "people", "ministries", "services", "church", "instance"] as const;
export type OperationGroup = (typeof operationGroups)[number];

type Operation = {
    group: OperationGroup;
    /** The shipped default */
    mode: ConfirmationMode;
    /** Confirmed in Advenia with a signed-in session, whatever the Church sets */
    sessionOnly?: boolean;
};

export const operations = {
    my_assignments: { group: "read", mode: "auto" },
    schedules: { group: "read", mode: "auto" },
    schedule: { group: "read", mode: "auto" },
    service_schedule: { group: "read", mode: "auto" },
    monthly_schedule: { group: "read", mode: "auto" },
    services: { group: "read", mode: "auto" },
    ministries: { group: "read", mode: "auto" },
    positions: { group: "read", mode: "auto" },
    my_unavailability: { group: "read", mode: "auto" },
    person_unavailability: { group: "read", mode: "auto" },
    swaps: { group: "read", mode: "auto" },
    church_attention: { group: "read", mode: "auto" },
    people: { group: "read", mode: "auto" },
    person: { group: "read", mode: "auto" },
    church_settings: { group: "read", mode: "auto" },
    instance_settings: { group: "read", mode: "auto" },
    participation_report: { group: "read", mode: "auto" },
    my_assignment_history: { group: "read", mode: "auto" },
    official_guides: { group: "read", mode: "auto" },
    record_my_unavailability: { group: "personal", mode: "auto" },
    respond_to_assignment: { group: "personal", mode: "auto" },
    request_swap: { group: "personal", mode: "conversation" },
    refuse_swap: { group: "personal", mode: "conversation" },
    withdraw_swap: { group: "personal", mode: "conversation" },
    accept_swap: { group: "personal", mode: "conversation" },
    assign_in_draft: { group: "schedules", mode: "auto" },
    unassign_in_draft: { group: "schedules", mode: "auto" },
    auto_fill_drafts: { group: "schedules", mode: "auto" },
    change_published_schedule: { group: "schedules", mode: "conversation" },
    publish_month: { group: "schedules", mode: "conversation" },
    publish_schedule: { group: "schedules", mode: "conversation" },
    discard_draft: { group: "schedules", mode: "conversation" },
    remove_schedule: { group: "schedules", mode: "conversation" },
    cancel_service: { group: "schedules", mode: "conversation" },
    resend_assignment_notification: { group: "schedules", mode: "conversation" },
    send_consent_requests: { group: "people", mode: "conversation", sessionOnly: true },
    register_person: { group: "people", mode: "conversation" },
    update_person: { group: "people", mode: "conversation" },
    set_person_active: { group: "people", mode: "conversation" },
    set_church_administrator: { group: "people", mode: "authenticated", sessionOnly: true },
    remove_person: { group: "people", mode: "authenticated", sessionOnly: true },
    create_ministry: { group: "ministries", mode: "conversation" },
    update_ministry: { group: "ministries", mode: "conversation" },
    delete_ministry: { group: "ministries", mode: "conversation" },
    name_ministry_leader: { group: "ministries", mode: "conversation" },
    remove_ministry_leader: { group: "ministries", mode: "conversation" },
    add_ministry_person: { group: "ministries", mode: "conversation" },
    remove_ministry_person: { group: "ministries", mode: "conversation" },
    create_position: { group: "ministries", mode: "conversation" },
    update_position: { group: "ministries", mode: "conversation" },
    archive_position: { group: "ministries", mode: "conversation" },
    create_service: { group: "services", mode: "conversation" },
    update_service: { group: "services", mode: "conversation" },
    delete_service: { group: "services", mode: "conversation" },
    update_church_settings: { group: "church", mode: "conversation" },
    export_church: { group: "church", mode: "authenticated", sessionOnly: true },
    update_instance_limits: { group: "instance", mode: "authenticated", sessionOnly: true },
    toggle_meta: { group: "instance", mode: "authenticated", sessionOnly: true },
    toggle_evolution: { group: "instance", mode: "authenticated", sessionOnly: true },
    create_church: { group: "instance", mode: "conversation" },
    delete_church: { group: "instance", mode: "authenticated", sessionOnly: true },
} as const satisfies Record<string, Operation>;
export type OperationName = keyof typeof operations;
export const operationNames = Object.keys(operations) as OperationName[];
export const isOperation = (name: string): name is OperationName => Object.hasOwn(operations, name);
/** The default confirmation expiry, in minutes */
export const defaultConfirmationMinutes = 15;

const rank: Record<ConfirmationMode, number> = { auto: 0, conversation: 1, authenticated: 2, disabled: 3 };
/** Whether `mode` asks more of the Person than `than` (disabled asks the most: it stops the operation). */
export const stricter = (mode: ConfirmationMode, than: ConfirmationMode) => rank[mode] > rank[than];

/** How an operation is confirmed in a Church now: its policy (or default), never below what a session rule demands. */
export function effectiveMode(policies: Partial<Record<OperationName, ConfirmationMode>>, operation: OperationName): ConfirmationMode {
    const definition: Operation = operations[operation];
    const mode = policies[operation] ?? definition.mode;
    return definition.sessionOnly && !stricter(mode, "conversation") ? "authenticated" : mode;
}
