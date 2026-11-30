import type { DataProtectionContact } from "./schemas";

// The Data protection contact as the Church row stores it: three columns, whole or absent (a database check keeps name
// and e-mail together).

type ContactColumns = {
    dataProtectionContactName: string | null;
    dataProtectionContactEmail: string | null;
    dataProtectionContactPhone: string | null;
};

/** The Data protection contact from its three columns (null: not set). */
export const contactFromColumns = (row: ContactColumns): DataProtectionContact | null =>
    row.dataProtectionContactName !== null && row.dataProtectionContactEmail !== null
        ? { name: row.dataProtectionContactName, email: row.dataProtectionContactEmail, phone: row.dataProtectionContactPhone }
        : null;

/** The Data protection contact into its three columns. */
export const contactColumns = ({ name, email, phone }: DataProtectionContact): ContactColumns => ({
    dataProtectionContactName: name,
    dataProtectionContactEmail: email,
    dataProtectionContactPhone: phone,
});

/** Selects the three columns. */
export const contactSelect = {
    dataProtectionContactName: true,
    dataProtectionContactEmail: true,
    dataProtectionContactPhone: true,
} as const;
