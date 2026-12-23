/** The part of the replies page with what people say everywhere, and what I'll answer. Only for me. */
import type { Comments, Listed } from "../../../netlify/lib/comments/comments";
import { isOwner } from "../../lib/owner";
import { showToast } from "../../scripts/toast";
import { call, find, make, timeAgo } from "../api";
import { attempt } from "../rows";

/** The ones that are read by themselves. */
const NAMES = { "hacker-news": "Hacker News", github: "GitHub" };

export async function loadComments() {
  if (!isOwner()) return;
  const { comments, checks } = await call<Comments>("GET", "comments");
  const waiting = comments.filter(({ isDone }) => !isDone);
  const done = comments.filter(({ isDone }) => isDone);
  find("#waiting").replaceChildren(...waiting.map(waitingRow));
  find("#done").replaceChildren(...done.map(doneRow));
  find("#finished").hidden = !done.length;
  find("#finished summary").textContent = `Done (${done.length})`;
  find("#checked").textContent = [
    ...(waiting.length ? [] : ["Nobody is waiting for an answer."]),
    ...describeChecks(checks),
  ].join(" ");
  find("#comments").hidden = false;
}

function describeChecks(checks: Comments["checks"]) {
  const each = Object.entries(NAMES).map(([source, name]) => {
    const { readAt, problem } = checks[source as keyof typeof NAMES];
    if (problem) return { name, how: `couldn’t be read. ${problem}` };
    return { name, how: readAt ? `checked ${timeAgo(readAt)}.` : "not checked yet." };
  });
  const byHow = Map.groupBy(each, ({ how }) => how);
  return [...byHow].map(([how, places]) => {
    const names = places.map(({ name }) => name).join(" and ");
    return `${names} ${how}`;
  });
}

function heading({ author, placeName, about, url, at }: Listed) {
  const isHere = url.startsWith("/");
  const link = make("a", { href: url, target: isHere ? "" : "_blank" }, about || "their comment");
  return make(
    "div",
    {},
    make("strong", {}, author),
    make("small", {}, ` on ${placeName}, ${timeAgo(at)}, about `, link),
  );
}

function waitingRow(comment: Listed) {
  const { id, author, text, url, place, placeName, isByHand, answer } = comment;
  const isHere = place === "site";
  const field = document.createElement("textarea");
  field.value = answer?.reply ?? "";
  if (isByHand)
    field.placeholder = `In your own words. ${placeName} doesn’t allow AI-written replies.`;
  const state = make("small", { role: "status" });

  let savedAt = answer?.savedAt;
  let saving = Promise.resolve();
  const save = () => {
    // One at a time, because each one has to name the save before it.
    saving = saving.then(async () => {
      state.textContent = "Saving…";
      try {
        const body = { id, reply: field.value.trim(), replaces: savedAt };
        ({ savedAt } = await call<{ savedAt: string }>("PUT", "comments", body));
        state.textContent = "Saved";
      } catch (error) {
        state.textContent = "Not saved";
        showToast((error as Error).message, { isProblem: true });
      }
    });
    return saving;
  };
  field.addEventListener("change", save);

  const done = make("button", { type: "button", className: "quiet" }, "Done");
  done.ariaLabel = `Done with ${author}`;
  done.addEventListener("click", () => settle(id, true));

  const send = make("button", { type: "button" }, isHere ? "Post reply" : "Copy and open");
  send.ariaLabel = `${send.textContent}: ${author}`;
  send.addEventListener("click", () => (isHere ? post() : copyAndOpen()));

  async function post() {
    const message = field.value.trim();
    if (!message) return field.focus();
    send.disabled = true;
    try {
      await saving; // leaving the box to press this has just started one
      await call("POST", "comments", { id, message });
      showToast("Your reply is up.");
      dispatchEvent(new Event("replied")); // the list below has it too
    } catch (error) {
      showToast((error as Error).message, { isProblem: true });
    } finally {
      send.disabled = false;
    }
  }

  async function copyAndOpen() {
    const reply = field.value.trim();
    try {
      if (reply) await navigator.clipboard.writeText(reply);
      window.open(url, "_blank", "noopener");
      if (reply) showToast("Copied. Paste it there, then press Done here.");
    } catch {
      showToast("That didn’t copy. Please copy it by hand.", { isProblem: true });
    }
  }

  const said = make("p", { className: "said" }, text);
  const note = answer?.note ? [make("p", { className: "note" }, answer.note)] : [];
  const label = make("label", {}, "Your reply");
  label.append(field);
  return make(
    "li",
    {},
    heading(comment),
    said,
    ...note,
    label,
    make("div", { className: "go" }, state, done, send),
  );
}

function doneRow(comment: Listed) {
  const back = make("button", { type: "button", className: "quiet" }, "Put back");
  back.ariaLabel = `Put back: ${comment.author}`;
  back.addEventListener("click", () => settle(comment.id, false));
  return make(
    "li",
    {},
    heading(comment),
    make("p", { className: "said" }, comment.text),
    make("div", { className: "go" }, back),
  );
}

async function settle(id: string, isDone: boolean) {
  try {
    await call("PUT", "comments", { id, isDone });
    await loadComments();
  } catch (error) {
    showToast((error as Error).message, { isProblem: true });
  }
}

const check = find<HTMLButtonElement>("#check");
check.addEventListener("click", async () => {
  check.disabled = true;
  await attempt(async () => {
    await call("POST", "comments", { check: true });
    await loadComments();
  });
  check.disabled = false;
});
