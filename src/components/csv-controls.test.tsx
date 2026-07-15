import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { MAX_CSV_CHARACTERS } from "@/lib/csv";

import { CsvControls } from "./csv-controls";

const ALICE = "0x1000000000000000000000000000000000000001";
const BOB = "0x2000000000000000000000000000000000000002";

const rows = [
  { id: "recipient-1", recipient: ALICE, amount: "1.25" },
  { id: "recipient-2", recipient: BOB, amount: "2" },
];

describe("CsvControls", () => {
  beforeEach(() => {
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      value: vi.fn(() => "blob:recipients"),
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      value: vi.fn(),
    });
  });

  it("imports a valid English recipient CSV", async () => {
    const onImport = vi.fn();
    render(<CsvControls rows={rows} onImport={onImport} />);
    const csv = "recipient,amount\n" + ALICE + ",1.5\n" + BOB + ",2";
    const file = new File([csv], "recipients.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });

    fireEvent.change(screen.getByLabelText("Choose recipient CSV"), {
      target: { files: [file] },
    });

    await waitFor(() =>
      expect(onImport).toHaveBeenCalledWith([
        { recipient: ALICE, amount: "1.5" },
        { recipient: BOB, amount: "2" },
      ]),
    );
    expect(screen.getByRole("status")).toHaveTextContent(
      "Imported 2 recipients.",
    );
    expect(
      screen.getByText("UTF-8 / recipient,amount / 2+ rows / up to 1.25 MB"),
    ).toBeVisible();
  });

  it("rejects files above the safe 1.25 MB import ceiling before reading", async () => {
    const onImport = vi.fn();
    render(<CsvControls rows={rows} onImport={onImport} />);
    const text = vi.fn(async () => "recipient,amount");
    const file = new File(["csv"], "oversized.csv", { type: "text/csv" });
    Object.defineProperty(file, "size", {
      configurable: true,
      value: MAX_CSV_CHARACTERS + 1,
    });
    Object.defineProperty(file, "text", { value: text });

    fireEvent.change(screen.getByLabelText("Choose recipient CSV"), {
      target: { files: [file] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "CSV files must be 1.25 MB or smaller.",
    );
    expect(text).not.toHaveBeenCalled();
    expect(onImport).not.toHaveBeenCalled();
  });

  it("shows physical CSV row errors and does not replace the list", async () => {
    const onImport = vi.fn();
    render(<CsvControls rows={rows} onImport={onImport} />);
    const csv = "recipient,amount\nnot-an-address,1\n" + BOB + ",0";
    const file = new File([csv], "invalid.csv", { type: "text/csv" });
    Object.defineProperty(file, "text", { value: async () => csv });

    fireEvent.change(screen.getByLabelText("Choose recipient CSV"), {
      target: { files: [file] },
    });

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "CSV row 2: Enter a valid EVM recipient address.",
    );
    expect(onImport).not.toHaveBeenCalled();
  });

  it("exports the current rows as a downloadable CSV", () => {
    const click = vi
      .spyOn(HTMLAnchorElement.prototype, "click")
      .mockImplementation(() => undefined);
    render(<CsvControls rows={rows} onImport={vi.fn()} />);

    fireEvent.click(screen.getByRole("button", { name: "Export CSV" }));

    expect(URL.createObjectURL).toHaveBeenCalledOnce();
    expect(click).toHaveBeenCalledOnce();
    expect(screen.getByRole("status")).toHaveTextContent(
      "Exported 2 recipient rows.",
    );
  });
});
