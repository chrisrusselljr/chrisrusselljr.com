/**
 * Starts Footfall's counter, which connects the pages of one visit without storing anything here. Only
 * loaded when the site has it. netlify/lib/stats/footfall.ts says more.
 */
import { isCountingOff } from "./privacy";

declare global {
  interface Window {
    footfall?: { did(name: string): void };
    /** The counter does nothing while this is true. */
    footfallOff?: boolean;
  }
}

/** Passes on something a visitor did, if there's a counter. The name is shown in Footfall as it is. */
export const did = (name: string) => window.footfall?.did(name);

export function startFootfall() {
  if (isCountingOff()) return;
  const counter = document.createElement("script");
  counter.src = "/api/footfall";
  Object.assign(counter.dataset, { product: "site", to: "/api/footfall" });
  document.head.append(counter);
}
