import { redirect } from "next/navigation";
import type { SearchParams } from "./report-page";

type ReportsPageProps = { params: Promise<{ church: string }>; searchParams: Promise<SearchParams> };

/** The Reports open on the first one, keeping any filters in the address (the layout checks access). */
export default async function ReportsPage({ params, searchParams }: ReportsPageProps) {
    const query = new URLSearchParams();
    for (const [key, value] of Object.entries(await searchParams)) {
        for (const each of Array.isArray(value) ? value : value === undefined ? [] : [value]) query.append(key, each);
    }
    const search = query.toString();
    redirect(`/${(await params).church}/reports/participation${search ? `?${search}` : ""}`);
}
