import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { RefreshInDetectedTimeZone, TimeZoneDetector } from "./time-zone-detector";

// One router for the whole life of the page, as the real one
const router = vi.hoisted(() => ({ refresh: vi.fn() }));
const { refresh } = router;
vi.mock("next/navigation", async (original) => ({ ...(await original<object>()), useRouter: () => router }));

const browserIn = (timeZone: string) =>
    vi.spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions").mockReturnValue({ timeZone } as Intl.ResolvedDateTimeFormatOptions);

beforeEach(() => {
    refresh.mockClear();
    document.cookie = "tz=; path=/; max-age=0";
});
afterEach(() => vi.restoreAllMocks());

it("stores the browser's zone without rendering the page again", () => {
    browserIn("Asia/Tokyo");
    renderWithIntl(<TimeZoneDetector />);
    expect(document.cookie).toContain("tz=Asia%2FTokyo");
    expect(refresh).not.toHaveBeenCalled();
});

it("renders a page with dates again once, with the zone already stored", () => {
    browserIn("Asia/Tokyo");
    let sent = "";
    refresh.mockImplementation(() => (sent = document.cookie));
    const { rerender } = renderWithIntl(<RefreshInDetectedTimeZone />);
    rerender(<RefreshInDetectedTimeZone />);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(sent).toContain("tz=Asia%2FTokyo");
});

it("also when an earlier page, without dates, stored the zone", () => {
    browserIn("Asia/Tokyo");
    document.cookie = "tz=Asia%2FTokyo; path=/";
    renderWithIntl(<RefreshInDetectedTimeZone />);
    expect(refresh).toHaveBeenCalledTimes(1);
});

it("renders nothing again when the page already has the browser's zone", () => {
    browserIn("UTC");
    renderWithIntl(<RefreshInDetectedTimeZone />);
    expect(refresh).not.toHaveBeenCalled();
});
