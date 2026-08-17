import { describe, expect, it } from "vitest";
import {
  excludesMotorSpend,
  isVehicleKind,
  lockFromAnswer,
  type MethodLock,
  methodsDisagree,
  methodsFromAnswers,
  motorDisposition,
  vehiclesOnMethod,
} from "./method-lock";

const VAN = "veh-van";
const CAR = "veh-car";

function lock(vehicleId: string, method: "mileage" | "actuals"): MethodLock {
  return {
    vehicleId,
    method,
    chosenAt: "2026-08-10",
    firstTaxYear: "2025/26",
  };
}

describe("VehicleKind — car and van are separate, and that is load-bearing", () => {
  it("accepts car, van and motorcycle", () => {
    expect(isVehicleKind("car")).toBe(true);
    expect(isVehicleKind("van")).toBe(true);
    expect(isVehicleKind("motorcycle")).toBe(true);
  });

  // The old fused value must not survive as a silent third state: a `car_van`
  // row reaching the allowance code could not be told apart from a car, and a
  // van has no capital allowance under the cash basis.
  it("rejects the old fused car_van value", () => {
    expect(isVehicleKind("car_van")).toBe(false);
  });

  it("rejects anything else", () => {
    expect(isVehicleKind("lorry")).toBe(false);
    expect(isVehicleKind(undefined)).toBe(false);
  });
});

describe("excludesMotorSpend", () => {
  it("excludes every motor cost once mileage is chosen", () => {
    // Aaron: choosing mileage means excluding ALL motor expense INCLUDING
    // capital allowances for the vehicle. Claiming both is the double-claim.
    expect(excludesMotorSpend(lock(VAN, "mileage"))).toBe(true);
  });

  it("keeps motor costs on actuals", () => {
    expect(excludesMotorSpend(lock(VAN, "actuals"))).toBe(false);
  });

  it("keeps motor costs when no choice has been made yet", () => {
    // Absence of a lock is NOT a decision to exclude — it means unasked.
    expect(excludesMotorSpend(null)).toBe(false);
  });
});

describe("methodsDisagree", () => {
  it("is false for one vehicle, whichever method", () => {
    expect(methodsDisagree([lock(VAN, "mileage")])).toBe(false);
    expect(methodsDisagree([lock(VAN, "actuals")])).toBe(false);
  });

  it("is false for two vehicles sharing a method", () => {
    // The single-method multi-vehicle subbie must never be asked which vehicle
    // a receipt belongs to — the answer cannot change what happens to it.
    expect(methodsDisagree([lock(VAN, "actuals"), lock(CAR, "actuals")])).toBe(
      false,
    );
  });

  it("is true once one vehicle is on mileage and another on actuals", () => {
    expect(methodsDisagree([lock(VAN, "mileage"), lock(CAR, "actuals")])).toBe(
      true,
    );
  });
});

describe("motorDisposition", () => {
  it("claims when no method has been recorded for any vehicle", () => {
    // Same posture as excludesMotorSpend(null): unasked is not a decision.
    expect(motorDisposition([], null)).toBe("claim");
  });

  it("drops everything under a single mileage vehicle, unattributed", () => {
    // The single-vehicle case must behave exactly as it did before the re-key:
    // no attribution question, motor spend gone.
    expect(motorDisposition([lock(VAN, "mileage")], null)).toBe("drop");
  });

  it("claims everything under a single actuals vehicle, unattributed", () => {
    expect(motorDisposition([lock(VAN, "actuals")], null)).toBe("claim");
  });

  it("drops for both when two vehicles are BOTH on mileage", () => {
    expect(
      motorDisposition([lock(VAN, "mileage"), lock(CAR, "mileage")], null),
    ).toBe("drop");
  });

  it("refuses to guess when the methods disagree and nobody named the vehicle", () => {
    // THE CASE THE RE-KEY EXISTS FOR. Guessing "drop" silently loses the
    // actuals van's real costs; guessing "claim" claims spend the mileage rate
    // already covers. Neither is visible on the page, so it must stay a
    // question.
    expect(
      motorDisposition([lock(VAN, "mileage"), lock(CAR, "actuals")], null),
    ).toBe("unattributed");
  });

  it("follows the attributed vehicle's own method once named", () => {
    const methods = [lock(VAN, "mileage"), lock(CAR, "actuals")];
    expect(motorDisposition(methods, VAN)).toBe("drop");
    expect(motorDisposition(methods, CAR)).toBe("claim");
  });

  it("refuses an attribution naming a vehicle with no recorded method", () => {
    // A stale client, or a vehicle dropped from the roster. Failing back to
    // outstanding is the only safe direction — inventing a method for it is
    // how a claim gets decided by a vehicle nobody chose for.
    expect(
      motorDisposition(
        [lock(VAN, "mileage"), lock(CAR, "actuals")],
        "veh-sold-last-year",
      ),
    ).toBe("unattributed");
  });
});

describe("methodsFromAnswers", () => {
  it("reads this year's method per vehicle, ignoring other kinds", () => {
    expect(
      methodsFromAnswers([
        {
          questionId: `motor_method:${VAN}`,
          kind: "motor_method",
          vehicleId: VAN,
          method: "mileage",
          businessMiles: 8_000,
        },
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 40,
        },
        {
          questionId: `motor_method:${CAR}`,
          kind: "motor_method",
          vehicleId: CAR,
          method: "actuals",
          businessMiles: null,
        },
      ]),
    ).toEqual([
      { vehicleId: VAN, method: "mileage" },
      { vehicleId: CAR, method: "actuals" },
    ]);
  });
});

describe("vehiclesOnMethod", () => {
  it("splits the roster by method", () => {
    const methods = [
      lock(VAN, "mileage"),
      lock(CAR, "actuals"),
      lock("veh-third", "actuals"),
    ];
    expect(vehiclesOnMethod(methods, "mileage")).toEqual([VAN]);
    expect(vehiclesOnMethod(methods, "actuals")).toEqual([CAR, "veh-third"]);
  });
});

describe("lockFromAnswer", () => {
  it("records the vehicle and the year the method was first chosen", () => {
    // The vehicle is what the lock is keyed on — losing it here would produce a
    // lock that binds the person, which is the rule Aaron superseded.
    const built = lockFromAnswer(
      {
        questionId: `motor_method:${VAN}`,
        kind: "motor_method",
        vehicleId: VAN,
        method: "mileage",
        businessMiles: 8_000,
      },
      "2025/26",
      "2026-08-10T09:00:00.000Z",
    );
    expect(built).toEqual({
      vehicleId: VAN,
      method: "mileage",
      chosenAt: "2026-08-10T09:00:00.000Z",
      firstTaxYear: "2025/26",
    });
  });

  it("ignores any answer that is not the method question", () => {
    expect(
      lockFromAnswer(
        {
          questionId: "use_of_home_hours",
          kind: "use_of_home_hours",
          hoursPerMonth: 40,
        },
        "2025/26",
        "2026-08-10T09:00:00.000Z",
      ),
    ).toBeNull();
  });
});
