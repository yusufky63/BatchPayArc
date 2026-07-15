import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";


import {
  RECIPIENT_PAGE_SIZE,
  RecipientList,
  type RecipientDraft,
} from "./recipient-list";

const rows: RecipientDraft[] = [
  {
    id: "recipient-1",
    recipient: "0x1000000000000000000000000000000000000001",
    amount: "12.5",
  },
  {
    id: "recipient-2",
    recipient: "0x2000000000000000000000000000000000000002",
    amount: "3",
  },
];

function createRows(
  count: number,
  idPrefix = "recipient",
): RecipientDraft[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `${idPrefix}-${index + 1}`,
    recipient: `0x${(index + 1).toString(16).padStart(40, "0")}`,
    amount: "1",
  }));
}

function renderRecipientList(
  overrides: Partial<ComponentProps<typeof RecipientList>> = {},
) {
  const props: ComponentProps<typeof RecipientList> = {
    rows,
    errors: {},
    onAdd: vi.fn(),
    onRemove: vi.fn(),
    onChange: vi.fn(),
    onBlur: vi.fn(),
    ...overrides,
  };

  return { props, ...render(<RecipientList {...props} />) };
}

describe("RecipientList", () => {
  it("renders two recipient rows and locks removal at the minimum", () => {
    const { props } = renderRecipientList();

    expect(screen.getByLabelText("Recipient 1 address")).toHaveValue(
      rows[0].recipient,
    );
    expect(screen.getByLabelText("Recipient 1 amount")).toHaveValue("12.5");
    expect(screen.getByLabelText("Recipient 2 address")).toHaveValue(
      rows[1].recipient,
    );
    expect(screen.getByLabelText("Recipient 2 amount")).toHaveValue("3");

    const removeButtons = screen.getAllByRole("button", {
      name: /remove recipient/i,
    });
    expect(removeButtons).toHaveLength(2);
    expect(removeButtons[0]).toBeDisabled();
    expect(removeButtons[1]).toBeDisabled();

    fireEvent.click(
      screen.getByRole("button", { name: /add another recipient/i }),
    );
    expect(props.onAdd).toHaveBeenCalledOnce();
  });

  it("removes a selected recipient when more than two rows exist", () => {
    const threeRows: RecipientDraft[] = [
      ...rows,
      {
        id: "recipient-3",
        recipient: "0x3000000000000000000000000000000000000003",
        amount: "1",
      },
    ];
    const { props } = renderRecipientList({ rows: threeRows });

    const secondRemoveButton = screen.getByRole("button", {
      name: "Remove recipient 2",
    });
    expect(secondRemoveButton).toBeEnabled();

    fireEvent.click(secondRemoveButton);
    expect(props.onRemove).toHaveBeenCalledWith("recipient-2");
  });

  it("associates an invalid field with an accessible error message", () => {
    renderRecipientList({
      errors: {
        "recipient-1": { recipient: "Enter a valid EVM recipient address." },
      },
    });

    const address = screen.getByLabelText("Recipient 1 address");
    const alert = screen.getByRole("alert");

    expect(address).toHaveAttribute("aria-invalid", "true");
    expect(address).toHaveAttribute(
      "aria-describedby",
      "recipient-1-address-error",
    );
    expect(address).toHaveAccessibleDescription(
      "Enter a valid EVM recipient address.",
    );
    expect(alert).toHaveAttribute("id", "recipient-1-address-error");
  });

  it("forwards field edits and blur events to the correct row", () => {
    const { props } = renderRecipientList();
    const address = screen.getByLabelText("Recipient 1 address");
    const amount = screen.getByLabelText("Recipient 2 amount");

    fireEvent.change(address, { target: { value: "0xabc" } });
    fireEvent.blur(address);
    fireEvent.change(amount, { target: { value: "7.25" } });
    fireEvent.blur(amount);

    expect(props.onChange).toHaveBeenNthCalledWith(
      1,
      "recipient-1",
      "recipient",
      "0xabc",
    );
    expect(props.onChange).toHaveBeenNthCalledWith(
      2,
      "recipient-2",
      "amount",
      "7.25",
    );
    expect(props.onBlur).toHaveBeenNthCalledWith(
      1,
      "recipient-1",
      "recipient",
    );
    expect(props.onBlur).toHaveBeenNthCalledWith(
      2,
      "recipient-2",
      "amount",
    );
  });

  it("paginates large lists in accessible 100-row pages with global labels", () => {
    const pagedRows = createRows(205);
    const { container } = renderRecipientList({ rows: pagedRows });

    expect(RECIPIENT_PAGE_SIZE).toBe(100);
    expect(container.querySelectorAll(".recipient-row")).toHaveLength(100);
    expect(screen.getByText("Page 1 of 3")).toBeVisible();
    expect(screen.getByText("Rows 1–100 of 205")).toBeVisible();
    expect(container.querySelector("#recipient-101-address")).toBeNull();

    fireEvent.click(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Next recipient page"]',
      )!,
    );

    expect(container.querySelector("#recipient-101-address")).toHaveValue(
      pagedRows[100].recipient,
    );
    expect(
      container.querySelector('[aria-label="Remove recipient 101"]'),
    ).toBeEnabled();
    expect(
      container.querySelector('label[for="recipient-101-address"]'),
    ).toHaveTextContent("Recipient 101 address");
    expect(screen.getByText("Page 2 of 3")).toBeVisible();
    expect(screen.getByText("Rows 101–200 of 205")).toBeVisible();
  });

  it("returns to the first page when an imported list replaces the rows", () => {
    const originalRows = createRows(205);
    const { container, props, rerender } = renderRecipientList({
      rows: originalRows,
    });
    fireEvent.click(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Next recipient page"]',
      )!,
    );
    expect(screen.getByText("Page 2 of 3")).toBeVisible();

    const importedRows = createRows(150, "imported");
    rerender(<RecipientList {...props} rows={importedRows} />);

    expect(screen.getByText("Page 1 of 2")).toBeVisible();
    expect(container.querySelector("#imported-1-address")).toHaveValue(
      importedRows[0].recipient,
    );
    expect(container.querySelector("#imported-101-address")).toBeNull();
  });

  it("reveals the page containing a requested global row index", async () => {
    const pagedRows = createRows(205);
    const { container, props, rerender } = renderRecipientList({
      rows: pagedRows,
    });
    expect(screen.getByText("Page 1 of 3")).toBeVisible();

    rerender(
      <RecipientList {...props} revealRowIndex={150} />,
    );

    await waitFor(() =>
      expect(container.querySelector("#recipient-151-address")).toHaveValue(
        pagedRows[150].recipient,
      ),
    );
    expect(screen.getByText("Page 2 of 3")).toBeVisible();
    expect(container.querySelector("#recipient-1-address")).toBeNull();
  });

  it("clamps back to the first page when the composer is reset", () => {
    const originalRows = createRows(205);
    const { container, props, rerender } = renderRecipientList({
      rows: originalRows,
    });
    fireEvent.click(
      container.querySelector<HTMLButtonElement>(
        '[aria-label="Next recipient page"]',
      )!,
    );
    expect(container.querySelector("#recipient-101-address")).toBeVisible();

    rerender(<RecipientList {...props} rows={originalRows.slice(0, 2)} />);

    expect(container.querySelector("#recipient-101-address")).toBeNull();
    expect(container.querySelector("#recipient-1-address")).toBeVisible();
    expect(
      screen.queryByRole("navigation", {
        name: "Recipient rows pagination",
      }),
    ).not.toBeInTheDocument();
  });

  it("opens the page containing a newly added row", () => {
    const firstPageRows = createRows(100);
    const { container, props, rerender } = renderRecipientList({
      rows: firstPageRows,
    });

    fireEvent.click(
      container.querySelector<HTMLButtonElement>(".add-recipient")!,
    );
    expect(props.onAdd).toHaveBeenCalledOnce();

    const addedRows = createRows(101);
    rerender(<RecipientList {...props} rows={addedRows} />);
    expect(screen.getByText("Page 2 of 2")).toBeVisible();
    expect(container.querySelector("#recipient-101-address")).toBeVisible();
  });

  it("keeps adding available for a 20,000-recipient paginated list", () => {
    const largeRows = createRows(20_000);

    const { container, props } = renderRecipientList({ rows: largeRows });

    expect(container.querySelector(".add-recipient")).toBeEnabled();
    expect(screen.getByText("20,000 recipients")).toBeVisible();
    expect(screen.getByText("Page 1 of 200")).toBeVisible();
    expect(container.querySelectorAll(".recipient-row")).toHaveLength(100);

    fireEvent.click(container.querySelector<HTMLButtonElement>(".add-recipient")!);
    expect(props.onAdd).toHaveBeenCalledOnce();
  });
});
