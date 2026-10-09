"use client";
import { Field } from "@base-ui/react/field";
import { Fieldset } from "@base-ui/react/fieldset";
import { createContext, type ReactNode, useCallback, useContext } from "react";

const Context = createContext({
  revisionId: null as string | null,
  editable: true,
});
export function RevisionProvider({
  revisionId,
  editable,
  children,
  disableControls = true,
}: {
  revisionId: string | null;
  editable: boolean;
  children: ReactNode;
  disableControls?: boolean;
}) {
  return (
    <Context.Provider value={{ revisionId, editable }}>
      {editable || !disableControls ? (
        children
      ) : (
        <Fieldset.Root disabled className="min-w-0 border-0 p-0">
          <Field.Root disabled>{children}</Field.Root>
        </Fieldset.Root>
      )}
    </Context.Provider>
  );
}
export function useRevisionContext() {
  return useContext(Context);
}

/** One request builder for all nested answer and payment decisions. */
export function useRevisionFetch(): typeof fetch {
  const { revisionId, editable } = useRevisionContext();
  return useCallback(
    (input: RequestInfo | URL, init?: RequestInit) => {
      if (!editable)
        return Promise.resolve(
          new Response(JSON.stringify({ error: "revision_required" }), {
            status: 409,
            headers: { "content-type": "application/json" },
          }),
        );
      if (!revisionId) return fetch(input, init);
      if (typeof init?.body !== "string")
        throw new Error("revision_body_required");
      return fetch(input, {
        ...init,
        body: JSON.stringify({ ...JSON.parse(init.body), revisionId }),
      });
    },
    [revisionId, editable],
  );
}

export function RevisionFields({ children }: { children: ReactNode }) {
  const { editable } = useRevisionContext();
  return editable ? (
    children
  ) : (
    <Fieldset.Root disabled className="min-w-0 border-0 p-0">
      <Field.Root disabled>{children}</Field.Root>
    </Fieldset.Root>
  );
}
