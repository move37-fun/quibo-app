/**
 * Contextual store review prompting. Checks eligibility (platform support, cooldown)
 * and requests in-app review when appropriate. Call after positive moments (e.g.
 * reaching final stop in compass, completing onboarding). Manual "Rate Wandr" in
 * Account remains the user-initiated path.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as StoreReview from "expo-store-review";
import { Platform } from "react-native";

const STORAGE_KEY_LAST_REQUEST = "@wandr/storeReview/lastRequestDate";
const STORAGE_KEY_REQUEST_COUNT = "@wandr/storeReview/requestCount";
const COOLDOWN_DAYS = 30;
const MAX_REQUESTS_PER_YEAR = 3;

function isStoreReviewSupported(): boolean {
  return Platform.OS === "ios" || Platform.OS === "android";
}

/**
 * Returns true if at least COOLDOWN_DAYS have passed since the last request,
 * and we haven't exceeded MAX_REQUESTS_PER_YEAR in the last 365 days.
 */
async function isWithinCooldown(): Promise<boolean> {
  try {
    const [lastStr, countStr] = await Promise.all([
      AsyncStorage.getItem(STORAGE_KEY_LAST_REQUEST),
      AsyncStorage.getItem(STORAGE_KEY_REQUEST_COUNT),
    ]);
    const last = lastStr ? new Date(lastStr).getTime() : 0;
    const count = countStr ? parseInt(countStr, 10) : 0;
    const now = Date.now();
    const daysSince = (now - last) / (24 * 60 * 60 * 1000);
    if (daysSince < COOLDOWN_DAYS) return true;
    if (count >= MAX_REQUESTS_PER_YEAR && last > now - 365 * 24 * 60 * 60 * 1000) return true;
    return false;
  } catch {
    return true; // on error, skip to avoid spamming
  }
}

async function recordRequest(): Promise<void> {
  try {
    const now = new Date().toISOString();
    const countStr = await AsyncStorage.getItem(STORAGE_KEY_REQUEST_COUNT);
    const lastStr = await AsyncStorage.getItem(STORAGE_KEY_LAST_REQUEST);
    const lastTime = lastStr ? new Date(lastStr).getTime() : 0;
    const oneYearAgo = Date.now() - 365 * 24 * 60 * 60 * 1000;
    const count = countStr ? parseInt(countStr, 10) : 0;
    const effectiveCount =
      lastTime < oneYearAgo ? 1 : Math.min(count + 1, MAX_REQUESTS_PER_YEAR);
    await Promise.all([
      AsyncStorage.setItem(STORAGE_KEY_LAST_REQUEST, now),
      AsyncStorage.setItem(STORAGE_KEY_REQUEST_COUNT, String(effectiveCount)),
    ]);
  } catch {
    // ignore
  }
}

/**
 * Requests in-app review if the platform supports it and cooldown allows.
 * Call after positive moments (final stop arrival, onboarding complete).
 * Returns true if the review was requested, false otherwise.
 */
export async function requestReviewIfEligible(): Promise<boolean> {
  if (!isStoreReviewSupported()) return false;
  try {
    const [hasAction, withinCooldown] = await Promise.all([
      StoreReview.hasAction(),
      isWithinCooldown(),
    ]);
    if (!hasAction || withinCooldown) return false;
    await StoreReview.requestReview();
    await recordRequest();
    return true;
  } catch {
    return false;
  }
}
