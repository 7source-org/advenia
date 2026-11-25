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
    /** Read the audit log */
    "audit:read": ["admin"],
    /** Instance administrator: list every Church, create, configure, deactivate and delete Churches */
    "churches:manage": ["admin"],
    /** Manage outbound webhooks */
    "webhooks:manage": ["admin"],
} satisfies Record<string, Role[]>;

export type Permission = keyof typeof permissions;

/** API key scopes: "read" allows GET only; "write" allows changes. Sessions have both. */
export const API_SCOPES = ["read", "write"] as const;
export type ApiScope = (typeof API_SCOPES)[number];

type Subject = { role: Role };

export function can(actor: Subject, permission: Permission): boolean {
    return (permissions[permission] as readonly Role[]).includes(actor.role);
}
