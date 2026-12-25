import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createElement } from "react";
import { expect, it, vi } from "vitest";
import { renderWithIntl } from "@test/helpers/render";
import { ApiReference } from "./api-reference";

/** Scalar's code: refused on its way the first time */
const load = vi.hoisted(() => vi.fn());
vi.mock("./load-scalar", () => ({ loadScalar: load }));

it("says that it is loading, that it failed, and marks as English what arrives", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let refuse = (_reason: Error) => {};
    load.mockImplementationOnce(() => new Promise((_resolve, reject) => (refuse = reject)));
    load.mockResolvedValue({ ApiReferenceReact: () => createElement("p", null, "Endpoints") });
    renderWithIntl(<ApiReference url="/api/docs" loading="Carregando a referência da API…" />, "pt-BR");
    expect(screen.getByRole("status")).toHaveTextContent("Carregando a referência da API…");

    refuse(new TypeError("Failed to load chunk"));
    expect(await screen.findByText("Sem conexão. Tente novamente.")).toBeInTheDocument();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
    expect((await screen.findByText("Endpoints")).closest("[lang]")).toHaveAttribute("lang", "en");
});
