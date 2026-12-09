import type { Classification, Method } from "./schema";

export const labels: Record<Classification, string> = {
  SUSPECTED_RED_LIGHT_RUNNING: "Suspected red-light running",
  STOP_LINE_ENCROACHMENT: "Stop-line encroachment",
  COMPLIANT: "Compliant",
  UNKNOWN: "Unknown",
};
export const classTones: Record<Classification, string> = {
  SUSPECTED_RED_LIGHT_RUNNING: "red",
  STOP_LINE_ENCROACHMENT: "amber",
  COMPLIANT: "green",
  UNKNOWN: "gray",
};
export const methodNames: Record<Method, string> = {single_line: "Single-line baseline", redwatch: "RedWatch"};

export function seconds(time: number | null, digits = 3) {
  return time === null ? "Unavailable" : `${time.toFixed(digits)} s`;
}
export function percent(value: number | null | undefined) {
  return value == null ? "Undefined" : `${(value * 100).toLocaleString("en", { maximumFractionDigits: 2 })}%`;
}
export function human(label: string) {
  return label.replaceAll("_", " ").toLowerCase();
}
