import Link from "next/link";
import Error04Illustration from "@/assets/svg/error-04-illustration";
import { Button } from "@/components/ui/button";

// Shared by the real 404 boundary and the Studio preview route.
const ErrorPage04 = () => {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-24 px-8 py-8 sm:py-16 lg:justify-between lg:py-24">
      <Error04Illustration
        aria-hidden="true"
        className="h-[clamp(300px,50vh,600px)] w-full max-w-[600px]"
      />

      <div className="text-center">
        <h1 className="mb-1.5 text-2xl font-semibold">Page not found</h1>
        <p className="mb-5">
          We couldn&apos;t find the page you&apos;re looking for.
        </p>
        <Button size="lg" render={<Link href="/" />}>
          Back to home page
        </Button>
      </div>
    </main>
  );
};

export default ErrorPage04;
