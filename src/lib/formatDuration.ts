/**
 * Format duration in minutes to a human-readable string
 * For durations over 60 minutes, displays as hours and minutes
 * Example: 200 minutes -> "3h 20m"
 * Example: 45 minutes -> "45m"
 * Example: 60 minutes -> "1h"
 */
export function formatDuration(minutes: number): string {
  if (!minutes || minutes <= 0) {
    return '0m';
  }

  // If less than 60 minutes, just show minutes
  if (minutes < 60) {
    return `${minutes}m`;
  }

  // Convert to hours and minutes
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;

  // If exactly hours with no minutes
  if (remainingMinutes === 0) {
    return `${hours}h`;
  }

  // Return hours and minutes
  return `${hours}h ${remainingMinutes}m`;
}

