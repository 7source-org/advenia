import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ReportError } from "./report-error";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

describe("ReportError", () => {
    beforeEach(() => vi.clearAllMocks());

    it("shows the refusal and a Try again button that refreshes the Report", async () => {
        renderWithIntl(<ReportError message="Too many Reports in a minute: wait a minute and try again." />);

        expect(screen.getByRole("alert")).toHaveTextContent("Too many Reports in a minute: wait a minute and try again.");
        await userEvent.click(screen.getByRole("button", { name: "Try again" }));
        expect(refresh).toHaveBeenCalledOnce();
    });
});
