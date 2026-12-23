import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { redirect } from "next/navigation";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { UnrecognizedActionError } from "next/dist/client/components/unrecognized-action-error";
import { ActionFailure } from "@/components/action-failure";
import { ConfirmDialog } from "@/components/confirm-dialog";
import type { ActionResult } from "@/lib/action";
import { renderWithIntl } from "@test/helpers/render";
import { useServerAction } from "./use-server-action";

const action = vi.fn<(id: string) => Promise<ActionResult>>();

function Screen() {
    const call = useServerAction();
    const [shown, setShown] = useState<Awaited<ReturnType<typeof action>>>();
    const [thrown, setThrown] = useState("");
    return (
        <>
            <button
                onClick={() =>
                    call(action, "a1").then(setShown, (error: Error & { digest?: string }) => setThrown(error.digest ?? error.message))
                }>
                {"Send"}
            </button>
            <ActionFailure failure={shown?.ok === false ? shown : undefined} />
            <p>{`Thrown: ${thrown}`}</p>
        </>
    );
}

async function send() {
    renderWithIntl(<Screen />);
    await userEvent.click(screen.getByRole("button", { name: "Send" }));
}

afterEach(() => vi.restoreAllMocks());

describe("calling a Server Action", () => {
    it("passes the arguments and a refusal of the service through", async () => {
        action.mockResolvedValueOnce({ ok: false, error: "Refused by the service" });
        await send();

        expect(action).toHaveBeenLastCalledWith("a1");
        expect(await screen.findByRole("alert")).toHaveTextContent(/^Refused by the service$/);
        expect(screen.queryByRole("button", { name: "Reload" })).not.toBeInTheDocument();
    });

    it.each(["Failed to fetch", "NetworkError when attempting to fetch resource.", "Load failed", "network error", "Connection closed."])(
        "says that there is no connection when the browser reports %j, and sends nothing again",
        async (message) => {
            action.mockClear();
            action.mockRejectedValueOnce(new TypeError(message));
            await send();

            expect(await screen.findByRole("alert")).toHaveTextContent(/^No connection\. Try again\.$/);
            window.dispatchEvent(new Event("online"));
            expect(action).toHaveBeenCalledOnce();
        },
    );

    it("offers to reload when Advenia was updated meanwhile", async () => {
        action.mockRejectedValueOnce(new UnrecognizedActionError("Server Action was not found on the server."));
        await send();

        expect(await screen.findByRole("alert")).toHaveTextContent("Advenia was updated while this page was open.");
        expect(screen.getByRole("button", { name: "Reload" })).toBeInTheDocument();
    });

    it("offers to sign in again, in another tab, when the session expired", async () => {
        action.mockResolvedValueOnce({ ok: false, error: "Your session has expired, sign in again", code: "UNAUTHORIZED" });
        await send();

        const link = await screen.findByRole("link", { name: "Sign in again" });
        expect(link).toHaveAttribute("href", "/sign-in");
        expect(link).toHaveAttribute("target", "_blank");
    });

    it("does not blame the connection for another failure", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        action.mockRejectedValueOnce(new Error("An unexpected response was received from the server."));
        await send();

        expect(await screen.findByRole("alert")).toHaveTextContent("Internal error, please try again later");
    });

    it("lets Next.js redirects and not-found errors through", async () => {
        action.mockImplementationOnce(async () => redirect("/central"));
        await send();
        expect(await screen.findByText(/^Thrown: NEXT_REDIRECT;.*\/central/)).toBeInTheDocument();
        expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    });
});

describe("the confirmation dialog", () => {
    it("stays open with the error when the answer never comes, whoever wrote the act", async () => {
        const onOpenChange = vi.fn();
        const act = () => action("a1");
        action.mockRejectedValueOnce(new TypeError("Failed to fetch"));
        renderWithIntl(<ConfirmDialog open onOpenChange={onOpenChange} title="Refuse?" onConfirm={act} />);
        await userEvent.click(screen.getByRole("button", { name: "Confirm" }));

        expect(await screen.findByRole("alert")).toHaveTextContent("No connection. Try again.");
        expect(onOpenChange).not.toHaveBeenCalled();

        action.mockResolvedValueOnce({ ok: true, data: undefined });
        await userEvent.click(await screen.findByRole("button", { name: "Confirm" }));
        await vi.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    });
});
