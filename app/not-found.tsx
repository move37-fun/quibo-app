import ErrorPage04 from "@/components/shadcn-studio/blocks/error-page-04/error-page-04";

// Covers unknown URLs and routes that call notFound(), including unpublished trades.
export default function NotFound() {
  return <ErrorPage04 />;
}
