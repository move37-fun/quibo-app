import type { CaseOwnership } from "@/lib/upload/case-ownership";

/** Prevent cached navigation back to this paid case's editable steps. */
export function paidStepRedirect(
  proof: CaseOwnership,
  destination: URL,
): string | null {
  const path = destination.pathname.replace(/\/$/, "");
  if (proof.kind === "token") {
    const root = `/upload/${encodeURIComponent(proof.token)}`;
    return [
      root,
      `${root}/documents`,
      `${root}/questions`,
      `${root}/bank`,
      `${root}/cis`,
      `${root}/review`,
    ].includes(path)
      ? `${root}/return`
      : null;
  }
  return ["/dashboard/documents", "/dashboard/questions"].includes(path) &&
    destination.searchParams.get("case") === proof.leadId
    ? `/dashboard/return?case=${encodeURIComponent(proof.leadId)}`
    : null;
}

/** Keep proofs in memory for this browser document, including after Form unmounts. */
export function createPaidNavigationGuard(
  browser: Window,
  page: Document,
  navigate = (target: string) => browser.location.replace(target),
) {
  const proofs = new Map<string, CaseOwnership>();
  const targetFor = (destination: URL) => {
    if (destination.origin !== browser.location.origin) return null;
    for (const proof of proofs.values()) {
      const target = paidStepRedirect(proof, destination);
      if (target) return target;
    }
    return null;
  };
  const restore = () => {
    const target = targetFor(new URL(browser.location.href));
    if (target) navigate(target);
  };
  const click = (event: MouseEvent) => {
    const anchor =
      event.target instanceof Element
        ? event.target.closest<HTMLAnchorElement>("a[href]")
        : null;
    if (!anchor) return;
    const target = targetFor(new URL(anchor.href));
    if (!target) return;
    event.preventDefault();
    event.stopPropagation();
    navigate(target);
  };
  browser.addEventListener("popstate", restore);
  browser.addEventListener("pageshow", restore);
  page.addEventListener("click", click, true);
  return {
    remember(proof: CaseOwnership) {
      proofs.set(
        proof.kind === "token"
          ? `token:${proof.token}`
          : `case:${proof.leadId}`,
        proof,
      );
    },
    dispose() {
      browser.removeEventListener("popstate", restore);
      browser.removeEventListener("pageshow", restore);
      page.removeEventListener("click", click, true);
    },
  };
}

let paidNavigationGuard:
  | ReturnType<typeof createPaidNavigationGuard>
  | undefined;

export function rememberPaidCase(proof: CaseOwnership) {
  paidNavigationGuard ??= createPaidNavigationGuard(window, document);
  paidNavigationGuard.remember(proof);
}
