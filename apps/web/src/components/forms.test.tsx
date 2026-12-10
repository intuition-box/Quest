import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { SubmitButton } from "./forms";

describe("SubmitButton while busy", () => {
  it("asks to confirm in the wallet by default", () => {
    render(
      <SubmitButton busy authenticated>
        Save
      </SubmitButton>,
    );
    expect(screen.getByRole("button").textContent).toBe(
      "Confirm in your wallet…",
    );
  });

  it("says what is happening when the wallet is asked for nothing", () => {
    render(
      <SubmitButton busy authenticated busyLabel="Saving…">
        Save
      </SubmitButton>,
    );
    expect(screen.getByRole("button").textContent).toBe("Saving…");
  });
});
