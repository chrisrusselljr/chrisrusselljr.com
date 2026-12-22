/** Whether this browser has asked not to be counted, on /privacy/ or in its own settings. */
const KEY = "dont-count-me";

/** Private windows can refuse storage, so a failure means no choice was saved. */
export function hasOptedOut() {
  try {
    return localStorage.getItem(KEY) !== null;
  } catch {
    return false;
  }
}

export function setOptedOut(optedOut: boolean) {
  if (optedOut) localStorage.setItem(KEY, "1");
  else localStorage.removeItem(KEY);
}

/** Global Privacy Control and Do Not Track are settings that some browsers offer. */
export const browserSaysNo = () =>
  (navigator as { globalPrivacyControl?: boolean }).globalPrivacyControl === true ||
  navigator.doNotTrack === "1";

export const isCountingOff = () => hasOptedOut() || browserSaysNo();
