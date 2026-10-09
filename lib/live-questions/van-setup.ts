import type { Vehicle } from "./method-lock";
import { type Answer, questionId } from "./types";

export type VanDetailsAnswer = Extract<Answer, { kind: "van_details" }>;

/** The same saved van answers for the token and signed-in journeys. */
export function vanSetupState(
  answers: readonly Answer[],
  knownVehicles: readonly Vehicle[],
): {
  van: Vehicle | null;
  decided: boolean;
  privateUsePercent: number | null;
  details: VanDetailsAnswer | null;
  ready: boolean;
} {
  const rosterAnswer = answers.find(
    (answer) =>
      answer.questionId === questionId("vehicle_roster") &&
      answer.kind === "vehicle_roster",
  );
  const roster =
    rosterAnswer?.kind === "vehicle_roster" ? rosterAnswer.vehicles : null;
  const oneVan = roster?.length === 1 && roster[0].kind === "van";
  const van =
    roster?.length === 0
      ? null
      : oneVan
        ? roster[0]
        : (knownVehicles.find((vehicle) => vehicle.kind === "van") ?? null);
  const decided = roster !== null && (roster.length === 0 || oneVan);
  const privateUseAnswer = answers.find(
    (answer) =>
      answer.questionId === questionId("vehicle_private_use", van?.id ?? ""),
  );
  const privateUsePercent =
    privateUseAnswer?.kind === "vehicle_private_use"
      ? privateUseAnswer.privateUsePercent
      : null;
  const detailsAnswer = answers.find(
    (answer) =>
      answer.questionId === questionId("van_details", van?.id ?? "") &&
      answer.kind === "van_details",
  );
  const details = detailsAnswer?.kind === "van_details" ? detailsAnswer : null;
  return {
    van,
    decided,
    privateUsePercent,
    details,
    ready:
      decided &&
      (roster?.length === 0 ||
        (privateUsePercent !== null && details !== null)),
  };
}
