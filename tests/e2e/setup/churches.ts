/** An English-speaking Church in Kenya; its first administrator is `administratorEmail` (invited when it has no login). */
export const kenyaChurch = (id: string, administratorEmail = `admin-${id}@example.com`) => ({
    name: `Nairobi ${id}`,
    slug: `nairobi-${id}`,
    country: "KE",
    timeZone: "Africa/Nairobi",
    defaultLanguage: "en",
    administratorEmail,
    administratorName: `Admin ${id}`,
});

/** Unique suffix for names and slugs (tests run in parallel against one database). */
export const unique = () => `${Date.now()}${Math.random().toString(36).slice(2, 6)}`;
