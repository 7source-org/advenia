import { render, screen } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import { PhoneInput } from "./phone-input";

const LABEL = "Phone";

it("defaults autoComplete to off so the browser does not offer the reader's own number for someone else", () => {
    render(<PhoneInput aria-label={LABEL} country="BR" value="" onChange={vi.fn()} />);
    expect(screen.getByLabelText(LABEL)).toHaveAttribute("autocomplete", "off");
});

it("lets the person's own profile opt in to autoComplete='tel'", () => {
    render(<PhoneInput aria-label={LABEL} country="BR" value="" onChange={vi.fn()} autoComplete="tel" />);
    expect(screen.getByLabelText(LABEL)).toHaveAttribute("autocomplete", "tel");
});
