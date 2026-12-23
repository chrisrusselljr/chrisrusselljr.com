/** Saves a box whenever I leave it, and says how that went on the small line beside it. */
import { showToast } from "../scripts/toast";

/**
 * Turns `send` into a save that waits for the one before it, because each has to name the version
 * the last one made. It resolves either way, so nothing has to catch it.
 */
export function saveInOrder<T extends unknown[]>(
  line: HTMLElement,
  send: (...changes: T) => Promise<void>,
) {
  let saving = Promise.resolve();
  return (...changes: T) => {
    saving = saving.then(async () => {
      line.textContent = "Saving…";
      try {
        await send(...changes);
        line.textContent = "Saved";
      } catch (error) {
        line.textContent = "Not saved";
        showToast((error as Error).message, { isProblem: true });
      }
    });
    return saving;
  };
}
