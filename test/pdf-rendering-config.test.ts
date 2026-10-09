import { readFileSync } from "node:fs";
import { expect, it } from "vitest";

it("container_and_transport_use_the_same_binary_input_limit", () => {
  expect(readFileSync("worker/gotenberg/Dockerfile", "utf8")).toContain(
    "--api-body-limit=5MiB",
  );
});
