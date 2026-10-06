// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RemoveUploadedStatement } from "./RemoveUploadedStatement";

afterEach(cleanup);
const fetchMock = vi.fn();
beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

describe("RemoveUploadedStatement", () => {
  it("sends a session case proof when removing from the dashboard", async () => {
    fetchMock.mockResolvedValue({ ok: true, json: async () => ({ ok: true }) });
    render(
      <RemoveUploadedStatement
        ownership={{ kind: "session", leadId: "mine" }}
        fileRef="opaque-ref"
        name="wrong.pdf"
        onRemoved={vi.fn()}
      />,
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Remove from this return" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove statement" }));
    await screen.findByRole("button", { name: "Remove from this return" });
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      ownership: { kind: "session", leadId: "mine" },
      fileRef: "opaque-ref",
    });
  });
  it("requires a second, explicit choice before removing a stored file", async () => {
    const onRemoved = vi.fn();
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({ ok: true }),
    });
    render(
      <RemoveUploadedStatement
        token="owner-token"
        fileRef="opaque-ref"
        name="wrong-card.pdf"
        onRemoved={onRemoved}
      />,
    );

    fireEvent.click(
      screen.getByRole("button", { name: "Remove from this return" }),
    );
    expect(fetchMock).not.toHaveBeenCalled();
    expect(
      screen.getByText(/Remove wrong-card.pdf from this return/),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Keep statement" }));
    expect(fetchMock).not.toHaveBeenCalled();

    fireEvent.click(
      screen.getByRole("button", { name: "Remove from this return" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Remove statement" }));
    expect(
      await screen.findByRole("button", { name: "Remove from this return" }),
    ).toBeTruthy();
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/upload/document-files/remove",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ token: "owner-token", fileRef: "opaque-ref" }),
      }),
    );
    expect(onRemoved).toHaveBeenCalledOnce();
  });
});
