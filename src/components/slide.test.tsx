import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { Slide, askSlide } from "./slide";

const ui = (group: string, id: string, label: string, enabled?: boolean) => (
    <Slide group={group} id={id} enabled={enabled}>
        <span>{label}</span>
    </Slide>
);

beforeEach(() => {
    vi.useFakeTimers();
    delete document.documentElement.dataset.move;
});

afterEach(() => {
    vi.useRealTimers();
    delete document.documentElement.dataset.move;
});

it("slides towards later when id increases and towards earlier when id decreases, only when asked", () => {
    const { rerender } = render(ui("schedules", "2028-11", "November"));
    expect(document.documentElement.dataset.move).toBeUndefined();
    expect(screen.getByText("November")).toBeInTheDocument();

    // Moving forward after askSlide() sets data-move="later"
    askSlide();
    rerender(ui("schedules", "2028-12", "December"));
    expect(document.documentElement.dataset.move).toBe("later");

    // Moving backward after askSlide() sets data-move="earlier"
    askSlide();
    rerender(ui("schedules", "2028-11", "November"));
    expect(document.documentElement.dataset.move).toBe("earlier");

    // Clears data-move after the safety timeout
    act(() => {
        vi.advanceTimersByTime(2000);
    });
    expect(document.documentElement.dataset.move).toBeUndefined();
});

it("does not slide when not asked, on popstate, across groups, or when disabled", () => {
    const { rerender } = render(ui("schedules", "2028-11", "November"));

    // Without askSlide() (e.g. direct navigation, filter or refresh)
    rerender(ui("schedules", "2028-12", "December"));
    expect(document.documentElement.dataset.move).toBeUndefined();

    // Browser Back cancels a pending askSlide()
    askSlide();
    window.dispatchEvent(new PopStateEvent("popstate"));
    rerender(ui("schedules", "2028-11", "November"));
    expect(document.documentElement.dataset.move).toBeUndefined();

    // Switching to another group never slides
    askSlide();
    rerender(ui("services", "2028-12", "Services"));
    expect(document.documentElement.dataset.move).toBeUndefined();

    // Disabled slides never set data-move
    askSlide();
    rerender(ui("services", "2029-01", "January", false));
    expect(document.documentElement.dataset.move).toBeUndefined();
});

it("keeps data-move cleared when the same id re-renders (filter, saved form, refresh)", () => {
    const { rerender } = render(ui("schedules", "2028-11", "Before"));
    rerender(ui("schedules", "2028-11", "After"));
    expect(document.documentElement.dataset.move).toBeUndefined();
    expect(screen.getByText("After")).toBeInTheDocument();
});
