import { notFound } from "next/navigation";
import { UpfrontOfferLandingPage } from "@/components/site/UpfrontOfferLandingPage";
import { UPLOAD_TOKEN_TTL_DAYS } from "@/config/uploads";
import { loadOfferEstimate } from "@/lib/estimate/offer-estimate";

/** Shared development-only token view for both offer variants. */
export async function renderOfferTokenPreview(
  offer: "guided" | "return-preparation",
  token: string,
) {
  const result = await loadOfferEstimate(token);
  if (result.kind === "not_found") notFound();
  if (result.kind === "expired") {
    return (
      <main className="mx-auto max-w-xl px-5 py-20 text-center">
        <h1 className="text-3xl font-bold">This link has expired</h1>
        <p className="mt-4 text-muted-foreground">
          For your security, these links last {UPLOAD_TOKEN_TTL_DAYS} days.
        </p>
        <a className="mt-5 inline-block underline" href="/contact">
          Get in touch for a new link
        </a>
      </main>
    );
  }
  if (result.kind === "unavailable") {
    return (
      <main className="mx-auto max-w-xl px-5 py-20 text-center">
        <h1 className="text-3xl font-bold">
          We can&apos;t estimate your refund from these details yet.
        </h1>
        <p className="mt-4 text-muted-foreground">
          Get in touch and we&apos;ll check what help is right for you.
        </p>
        <a className="mt-5 inline-block underline" href="/contact">
          Get in touch
        </a>
      </main>
    );
  }

  return (
    <UpfrontOfferLandingPage
      offer={offer}
      estimate={result.kind === "estimate" ? result : null}
    />
  );
}
