// Role-based access control (safe to import in client components). Services call `authorize()`
// (./authorize.ts); pages and menus use `can()` to hide
// what the user can't access. Add permissions here (one line each) — never check roles by name elsewhere.

export const ROLES = ["user", "admin"] as const;
export type Role = (typeof ROLES)[number];

export const toRole = (value: unknown): Role => (value === "admin" ? "admin" : "user");

const permissions = {
    /** See other users (list, details) */
    "users:read": ["admin"],
    /** Invite users, change roles, deactivate/reactivate accounts */
    "users:manage": ["admin"],
    /** Read the instance-level audit log (what happens inside a Church is in that Church's: `church:audit`) */
    "audit:read": ["admin"],
    /** Configure the Instance-managed WhatsApp providers. */
    "instance:manage-whatsapp": ["admin"],
    "instance:manage-ai": ["admin"],
    "assistant:personal": ["admin", "user"],
    /** Instance administrator: list every Church, create, configure, deactivate and delete Churches */
    "churches:manage": ["admin"],
} satisfies Record<string, Role[]>;

export type Permission = keyof typeof permissions;

/** API key scopes: "read" allows GET and the people searches (`POST <list>/search`); "write" allows changes. Sessions have both. */
export const API_SCOPES = ["read", "write"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

type Subject = { role: Role };
/** Reject a long-running request if the Login no longer holds its original role. */
export const roleUnchanged = (actor: Subject, role: unknown) => actor.role === toRole(role);

/**
 * An actor's standing in one Church (from the Church context, src/features/churches): the Church administrator role
 * comes from their active Link; `ministryLeader` when that Link leads at least one Ministry (not deleted) of the
 * Church; `linked` is any active Link; `instanceAdministrator` sees every Church read-only.
 */
export const CHURCH_ROLES = ["churchAdministrator", "ministryLeader", "linked", "instanceAdministrator"] as const;
export type ChurchRole = (typeof CHURCH_ROLES)[number];

const churchPermissions = {
    /** See the Church: its Home and every read-only screen */
    "church:view": ["churchAdministrator", "linked", "instanceAdministrator"],
    /** Run the Church: its settings and webhooks */
    "church:administer": ["churchAdministrator"],
    /** See operational attention for the Schedules the caller manages */
    "church:home-operations": ["churchAdministrator", "ministryLeader"],
    /** Name and remove the Church's administrators — the Instance administrator may in any Church */
    "church:administrators": ["churchAdministrator", "instanceAdministrator"],
    /** See the Church's webhook endpoints and their deliveries (managing them is `church:administer`) */
    "church:webhooks": ["churchAdministrator", "instanceAdministrator"],
    /** Read the Church's audit log (the Instance administrator may read any Church's) */
    "church:audit": ["churchAdministrator", "instanceAdministrator"],
    /** Open the Church's settings: its administrators keep them; the Instance administrator reads them and changes the slug */
    "church:settings": ["churchAdministrator", "instanceAdministrator"],
    /** Read a Church's calendar and dated Services */
    "church:services": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Browse published Schedules in the Church */
    "church:schedules": ["churchAdministrator", "linked", "instanceAdministrator"],
    /** Generate the notice-board sheet of any Service, and know what is not published yet */
    "church:print-schedules": ["churchAdministrator", "ministryLeader"],
    /** Generate a month's notice-board sheets at once: every Ministry's, or every Service's */
    "church:print-month-schedules": ["churchAdministrator"],
    /** Browse and participate in Swaps and Handovers in the Church */
    "church:swaps": ["churchAdministrator", "linked", "instanceAdministrator"],
    /**
     * Read Swaps and Handovers of others in the Church: Church administrators and Instance administrator across the
     * Church, Ministry leaders across Ministries they lead (the swaps service narrows it)
     */
    "church:swaps-oversight": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Read Swaps and Handovers across the entire Church (`scope: "church"`) */
    "church:swaps-all": ["churchAdministrator", "instanceAdministrator"],
    /** Inspect Service coverage in Schedules without local management rights. */
    "church:inspect-schedules": ["instanceAdministrator"],
    /**
     * Manage the Schedules of some Ministry. Only decides which assistant tools are offered: the schedules service
     * narrows each change to the Ministries the caller leads (`ministry:manage-schedules`).
     */
    "church:manage-schedules": ["churchAdministrator", "ministryLeader"],
    /** Plan the Church's Services */
    "church:manage-services": ["churchAdministrator"],
    /** See the Church's Ministries */
    "church:ministries": ["churchAdministrator", "linked", "instanceAdministrator"],
    /** Create, edit and delete the Church's Ministries (the Instance administrator only once named its administrator) */
    "church:manage-ministries": ["churchAdministrator"],
    /**
     * See the Church's people (the People list and a Person), with or without a login. A Ministry leader sees the whole
     * Church by name, photo and church office, and contacts only of their Ministries' people (the persons service)
     */
    "church:people": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Read everything the Church keeps on all its people but notes: contacts, birth date, login, role, Invitation */
    "church:people-details": ["churchAdministrator", "instanceAdministrator"],
    /** Register a Person in the Church (a Ministry leader only into at least one of the Ministries they lead) */
    "church:register-people": ["churchAdministrator", "ministryLeader"],
    /** Edit, deactivate, reactivate and invite the Church's people, set their church office, register them anywhere */
    "church:manage-people": ["churchAdministrator"],
    /** Read the Privacy notice's draft and every published version (anyone reads the current one; writing is `church:administer`) */
    "church:privacy-notice": ["churchAdministrator", "instanceAdministrator"],
    /**
     * Read the Church's Delivery log: its administrators all of it, the Instance administrator read-only, a Ministry
     * leader the entries about their Ministries' Assignments (the notifications service narrows it)
     */
    "church:delivery-log": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Resend an Assignment Notification from the Delivery log (a Ministry leader only their Ministries' Assignments) */
    "church:resend-notifications": ["churchAdministrator", "ministryLeader"],
    /**
     * Read a Person's Unavailabilities in the Church: its administrators everyone's, a Ministry leader those of their
     * Ministries' people and of people their Schedules assign (the unavailability service narrows it), the Instance
     * administrator the periods without reasons
     */
    "church:unavailability": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Read the reason of an Unavailability one may see (never the Instance administrator) */
    "church:unavailability-reasons": ["churchAdministrator", "ministryLeader"],
    /** Record, edit and delete the Church's Unavailabilities (a Ministry leader only for their Ministries' people) */
    "church:record-unavailability": ["churchAdministrator", "ministryLeader"],
    /** Record, edit and delete the Church's Unavailabilities for anyone in the Church */
    "church:manage-unavailability": ["churchAdministrator"],
    /** Read and write the private notes the Church keeps on its people (the person can see them; the Instance can't) */
    "church:people-notes": ["churchAdministrator"],
    /**
     * Read the Church's Reports: its administrators and the Instance administrator (read-only) about every Ministry, a
     * Ministry leader about the Ministries they lead (the reports service narrows it)
     */
    "church:reports": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Report on every Ministry of the Church, deleted ones included */
    "church:reports-all-ministries": ["churchAdministrator", "instanceAdministrator"],
    /** Read the names of people awaiting Consent in Reports, as on Schedules (never the Instance administrator) */
    "church:reports-awaiting-consent-names": ["churchAdministrator", "ministryLeader"],
    /**
     * Read the reasons in the Swap history, as `ministry:read-swaps-reasons`: Church administrators, and leaders on the
     * Ministries they lead (the only ones they report on); never the Instance administrator
     */
    "church:reports-swap-reasons": ["churchAdministrator", "ministryLeader"],
    /** Export the Church to move it to another Instance: everyone's data, notes and minors (never the Instance administrator) */
    "church:export": ["churchAdministrator"],
} satisfies Record<string, ChurchRole[]>;

export type ChurchPermission = keyof typeof churchPermissions;

type ChurchSubject = { churchRoles: readonly ChurchRole[] };

/**
 * An actor's standing in one Ministry of a Church (the Ministry context, src/features/ministries): their Church roles
 * plus `ministryLeader` when their active Link leads this Ministry. Leading one Ministry says nothing about the others:
 * the Church role of the same name (leading some Ministry) never carries over.
 */
export type MinistryRole = ChurchRole;

const ministryPermissions = {
    /** Read and edit private Schedules for this Ministry. */
    "ministry:manage-schedules": ["churchAdministrator", "ministryLeader"],
    /** Manage explicit Positions: its Church administrators and own leaders */
    "ministry:manage-positions": ["churchAdministrator", "ministryLeader"],
    /** Name and remove the Ministry's leaders (a leader may step down): its Church administrators and its own leaders */
    "ministry:manage-leaders": ["churchAdministrator", "ministryLeader"],
    /** Write the note its Assignment Notifications and reminders carry: its Church administrators and leaders */
    "ministry:edit-note": ["churchAdministrator", "ministryLeader"],
    /** Resend the Notification of one of its published Assignments (after fixing a contact): its Church administrators and leaders */
    "ministry:resend-notifications": ["churchAdministrator", "ministryLeader"],
    /** Add and remove who serves in the Ministry (a person serving may leave it, never join): its Church administrators and leaders */
    "ministry:manage-people": ["churchAdministrator", "ministryLeader"],
    /** See the contacts of who serves in the Ministry and who of them is inactive (others see names and photos) */
    "ministry:people-details": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Read Pending and historical Swaps and Handovers in this Ministry */
    "ministry:read-swaps": ["churchAdministrator", "ministryLeader", "instanceAdministrator"],
    /** Read optional `reason` and awaiting-Consent names on this Ministry's Swaps and Handovers (never the Instance administrator) */
    "ministry:read-swaps-reasons": ["churchAdministrator", "ministryLeader"],
} satisfies Record<string, MinistryRole[]>;

export type MinistryPermission = keyof typeof ministryPermissions;

type MinistrySubject = { ministryRoles: readonly MinistryRole[] };

/** The Ministry roles of an actor whose Church roles are `churchRoles` and who leads (or not) the Ministry. */
export function ministryRolesOf(churchRoles: readonly ChurchRole[], leads: boolean): MinistryRole[] {
    return [...churchRoles.filter((role) => role !== "ministryLeader"), ...(leads ? (["ministryLeader"] as const) : [])];
}

/**
 * The Church roles of an actor's standing in one Church: their active Link in it (null: none, or the Church is
 * inactive), whether it leads a Ministry there, and whether they are an Instance administrator. The Church context
 * resolves it on the server; the AppShell uses it to show the Church's screens a person may open.
 */
export function churchRolesOf(link: { churchAdministrator: boolean; ministryLeader: boolean } | null, actor: Subject): ChurchRole[] {
    return [
        ...(link ? (["linked"] as const) : []),
        ...(link?.churchAdministrator ? (["churchAdministrator"] as const) : []),
        ...(link?.ministryLeader ? (["ministryLeader"] as const) : []),
        ...(can(actor, "churches:manage") ? (["instanceAdministrator"] as const) : []),
    ];
}

/** Global permission of an actor, a Church permission of a Church context, or a Ministry permission of a Ministry context. */
export function can(actor: Subject, permission: Permission): boolean;
export function can(context: ChurchSubject, permission: ChurchPermission): boolean;
export function can(context: MinistrySubject, permission: MinistryPermission): boolean;
export function can(
    subject: Subject | ChurchSubject | MinistrySubject,
    permission: Permission | ChurchPermission | MinistryPermission,
): boolean {
    // By the permission, not the subject: a Ministry context is also a Church context
    if (permission in ministryPermissions) {
        const allowed: readonly MinistryRole[] = ministryPermissions[permission as MinistryPermission];
        return (subject as MinistrySubject).ministryRoles.some((role) => allowed.includes(role));
    }
    if (permission in churchPermissions) {
        const allowed: readonly ChurchRole[] = churchPermissions[permission as ChurchPermission];
        return (subject as ChurchSubject).churchRoles.some((role) => allowed.includes(role));
    }
    return (permissions[permission as Permission] as readonly Role[]).includes((subject as Subject).role);
}
