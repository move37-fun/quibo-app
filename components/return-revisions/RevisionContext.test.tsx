// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import "../../test/dom-stubs";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import {
  RevisionProvider,
  useRevisionContext,
  useRevisionFetch,
} from "./RevisionContext";

afterEach(cleanup);
it("actually disables Base UI controls in a read-only paid review", () => {
  const change = vi.fn();
  render(
    <RevisionProvider revisionId={null} editable={false}>
      <Checkbox aria-label="Work" onCheckedChange={change} />
      <Input aria-label="Amount" />
      <Button>Save</Button>
    </RevisionProvider>,
  );
  const box = screen.getByRole("checkbox");
  expect(box.getAttribute("aria-disabled")).toBe("true");
  fireEvent.click(box);
  expect(change).not.toHaveBeenCalled();
  expect((screen.getByRole("textbox") as HTMLInputElement).disabled).toBe(true);
  expect(
    (screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).matches(
      ":disabled",
    ),
  ).toBe(true);
});
function Consumer() {
  const revision = useRevisionContext();
  return <output>{JSON.stringify(revision)}</output>;
}
it("provides active selector and editability", () => {
  render(
    <RevisionProvider revisionId="draft-a" editable>
      <Consumer />
    </RevisionProvider>,
  );
  expect(screen.getByRole("status").textContent).toContain(
    '"revisionId":"draft-a"',
  );
});

function Saver() {
  const request = useRevisionFetch();
  return (
    <button
      type="button"
      onClick={() =>
        void request("/api/dashboard/answers", {
          method: "POST",
          body: JSON.stringify({
            ownership: { kind: "token", token: "private" },
            answers: [{ questionId: "a" }, { questionId: "b" }],
          }),
        })
      }
    >
      Pair
    </button>
  );
}
it("tags every paired submission with the active draft", () => {
  const request = vi
    .spyOn(globalThis, "fetch")
    .mockResolvedValue(new Response("{}"));
  render(
    <RevisionProvider revisionId="draft-a" editable>
      <Saver />
    </RevisionProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Pair" }));
  expect(JSON.parse(String(request.mock.calls[0][1]?.body))).toMatchObject({
    revisionId: "draft-a",
    answers: [{ questionId: "a" }, { questionId: "b" }],
  });
  vi.restoreAllMocks();
});
