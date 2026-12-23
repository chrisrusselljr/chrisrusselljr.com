import { Fixable } from "./fixable.ts";

/**
 * A key from the settings, if it's there. One with a line break pasted into it would make fetch fail with
 * the whole key in its message, which would then be in the log.
 */
export function readKey(name: string) {
  const key = process.env[name]?.trim();
  if (key && !/^[\x21-\x7e]+$/.test(key)) {
    throw new Fixable(`${name} has a space or a line break inside it. Please paste it again.`);
  }
  return key || undefined;
}
