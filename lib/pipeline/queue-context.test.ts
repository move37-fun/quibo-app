import { expect, it } from "vitest";
import { readEnv } from "@/lib/env";
import { withQueueEnv } from "./queue-context";

it("reads a cold queue invocation's bindings without mutating process.env", async () => {
  const old = process.env.ANTHROPIC_API_KEY;
  const [first, second] = await Promise.all([
    withQueueEnv({ ANTHROPIC_API_KEY: "first" }, async () => {
      await Promise.resolve();
      return readEnv("ANTHROPIC_API_KEY");
    }),
    withQueueEnv({ ANTHROPIC_API_KEY: "second" }, async () => {
      await Promise.resolve();
      return readEnv("ANTHROPIC_API_KEY");
    }),
  ]);
  expect([first, second]).toEqual(["first", "second"]);
  expect(process.env.ANTHROPIC_API_KEY).toBe(old);
});
