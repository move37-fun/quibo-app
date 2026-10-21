import { beforeEach, expect, it, vi } from "vitest";

const maybeSingle = vi.hoisted(() => vi.fn());
const select = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server", () => ({
  getServiceSupabase: () => ({
    from: () => ({ select }),
  }),
}));

import { contactDetailsFor } from "./case-details";

beforeEach(() => {
  maybeSingle.mockReset();
  select.mockReset().mockReturnValue({ eq: () => ({ maybeSingle }) });
});

it("reads only saved contact fields and labels the captured trade", async () => {
  maybeSingle.mockResolvedValue({
    data: {
      name: "Synthetic Customer",
      email: "synthetic@example.com",
      mobile: "07123456789",
      product: "brickie",
      consent: true,
    },
    error: null,
  });
  expect(await contactDetailsFor("case-1")).toEqual({
    name: "Synthetic Customer",
    email: "synthetic@example.com",
    phone: "07123456789",
    trade: "Bricklayer",
  });
  expect(select).toHaveBeenCalledWith("name,email,mobile,product,consent");
});

it("does not prefill a case without saved contact permission", async () => {
  maybeSingle.mockResolvedValue({
    data: {
      name: "Synthetic Customer",
      email: "synthetic@example.com",
      mobile: "07123456789",
      product: "brickie",
      consent: false,
    },
    error: null,
  });
  expect(await contactDetailsFor("case-1")).toBeNull();
});
