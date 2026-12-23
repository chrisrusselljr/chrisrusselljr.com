/**
 * The "Remember me too" box beside "Continue with Google". A tick only counts for the sign-in it was
 * made for, so it's kept while they're away at Google and then used or dropped.
 */
import { showToast } from "../scripts/toast";
import { mayAskAgain, sendAnswer } from "./remember";

const KEY = "remember-account";

export function keepTick(isTicked: boolean) {
  if (isTicked) sessionStorage.setItem(KEY, "1");
  else sessionStorage.removeItem(KEY);
}

/** Whether the box was ticked. It's dropped first, so an old tick can't count for a later sign-in. */
function takeTick() {
  try {
    const wasTicked = sessionStorage.getItem(KEY) !== null;
    keepTick(false);
    return wasTicked;
  } catch {
    return false; // without storage, there was never a tick
  }
}

/** Links the account if they ticked the box and then signed in. After a Cancel, nothing happens. */
export async function finishTick(hasJustSignedIn: boolean) {
  const wasTicked = takeTick();
  if (!wasTicked || !hasJustSignedIn || !mayAskAgain()) return;
  try {
    await sendAnswer("yes", { account: true });
    showToast("You’re signed in, and I’ll remember you.");
  } catch {
    showToast("You’re signed in, but I couldn’t save that you want to be remembered.", {
      isProblem: true,
    });
  }
}
