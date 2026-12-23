/** Runs the edit page: loads a post, saves it as I type, and publishes it. */
import type { Editor } from "@tiptap/core";
import { countChanges } from "../../netlify/lib/posts/changes";
import { DOMAIN, OWNER } from "../config";
import { showToast } from "../scripts/toast";
import { countWords, readingTime, slugify } from "../lib/text";
import { askClaude, call, type Draft, find, make, type PostState, timeAgo } from "./api";
import { createEditor } from "./editor";
import { uploadImage, uploadVideo } from "./images";
import type { SignedIn } from "./passkeys";
import { createPreview, type Device } from "./preview";

const SAVE_DELAY = 800;
/** How often to look for changes Claude has made while this page is open. */
const CHECK_EVERY = 5000;
/** A press this soon after someone else's change was meant for what was there before it. */
const TOO_SOON = 1500;

const id = new URLSearchParams(location.search).get("id") ?? "";
const path = `posts/${encodeURIComponent(id)}`;

const title = find<HTMLTextAreaElement>("#title");
const slug = find<HTMLInputElement>("#slug");
const description = find<HTMLTextAreaElement>("#description");
const status = find("#status");
const publish = find<HTMLButtonElement>("#publish");
const approve = find<HTMLButtonElement>("#approve");
const settings = find<HTMLDialogElement>("#settings");
const more = find("#more");
const bar = find("#state");
const history = find<HTMLDialogElement>("#history");

type Text = Pick<Draft, "title" | "slug" | "description" | "body">;

let editor: Editor;
let mayPublish = true;
/** Only I can approve. */
let isMine = false;
/** What the server calls whoever is signed in. */
let myName: string;
let preview: ReturnType<typeof createPreview>;
let state: PostState;
/** The text as last saved. The body is as the editor writes it, so opening a post isn't a change. */
let saved: Text;
let timer: number | undefined;
/** Saves run one at a time, because each needs the version the last one returned. */
let queue: Promise<unknown> = Promise.resolve();
let busy = false;
/** Until I type an address myself, it follows the title. */
let slugFollowsTitle = false;
/** Set while there's a newer version that I haven't dealt with. */
let clash = false;
/** Set while the last save didn't work. */
let isUnsaved = false;
/** Set from when I press "Publish now" until anything changes, which is how long I can undo it. */
let justPublished = false;
/** Who changed the post while I was looking at it, if I haven't been able to check it yet. */
let changedBy: string | null = null;
/** What was on screen before someone else's latest change, and when that change arrived. */
let arrival: { before: Text; at: number } | null = null;

const onScreen = (): Text => ({
  title: title.value.trim(),
  slug: slugify(slug.value),
  description: description.value.trim(),
  body: editor.getMarkdown(),
});

/** What's on screen that hasn't been saved. */
function changes(): Partial<Text> {
  const now = onScreen();
  const keys = Object.keys(now) as (keyof Text)[];
  return Object.fromEntries(
    keys.filter((key) => now[key] !== saved[key]).map((key) => [key, now[key]]),
  );
}
const hasChanges = () => Object.keys(changes()).length > 0;

/** The small line at the top, about saving. The status bar says where the post stands. */
const say = (text: string) => (status.textContent = text);

const showError = (error: unknown) => {
  say((error as Error).message);
  find("#problem").textContent = (error as Error).message; // the bar is hard to see behind a dialog
};

// Saving

function save() {
  clearTimeout(timer);
  timer = undefined;
  queue = queue
    .catch(() => {}) // the save that failed has already said so
    .then(async () => {
      const changed = changes();
      if (clash || !Object.keys(changed).length) return;
      say("Saving…");
      busy = true;
      try {
        show(await call<PostState>("PUT", path, { version: state.version, changes: changed }));
        saved = { ...saved, ...changed };
      } catch (error) {
        // The usual reason is that Claude saved first. Then I choose which to keep.
        isUnsaved = true;
        showState();
        if (!(await findClash())) throw error;
      } finally {
        busy = false;
      }
    });
  queue.catch(showError);
  return queue;
}

function changed() {
  showSearchResult();
  preview.update();
  if (clash) return;
  say("Typing…");
  clearTimeout(timer);
  timer = window.setTimeout(save, SAVE_DELAY);
}

async function findClash() {
  const newer = await call<PostState>("GET", path);
  clash = newer.version !== state.version;
  find("#clash").hidden = !clash;
  if (clash) {
    say("Not saved");
    showState();
    if (find("#panes").dataset.view === "preview") setView("write"); // where the choice is
  }
  return clash;
}

/** Runs an action after any unsaved typing has been saved. */
async function afterSaving(action: () => Promise<void>) {
  try {
    await save();
    if (!clash) await action();
  } catch (error) {
    showError(error);
  }
}

// Showing

/** Updates everything around the text. The text itself is left alone. */
function show(next: PostState) {
  if (next.version !== state?.version) {
    justPublished = false;
    changedBy = null;
  }
  state = next;
  isUnsaved = false;
  find("#problem").textContent = "";
  say("Saved");
  showState();
  const { live, note, approvedAt } = state.post;
  approve.hidden = !isMine || isOut();
  approve.disabled = Boolean(approvedAt) || !state.isReady;
  approve.textContent = approvedAt
    ? "Approved for Claude to publish"
    : "Approve for Claude to publish later";

  find("#note").hidden = !note;
  find("#note-text").textContent = note ?? "";

  const unpublish = find("#unpublish");
  unpublish.hidden = !live || !mayPublish;
  find("#open-more").hidden = approve.hidden && unpublish.hidden;

  const items = (messages: string[]) => messages.map((text) => make("li", { textContent: text }));
  find("#suggestions").replaceChildren(...items(state.suggestions));
  showSearchResult();
}

/** Whether readers already see all of it. */
const isOut = () => state.post.live !== null && !state.changes;

type Look = "waiting" | "live" | "approved" | "draft";

/** What the status bar says: how it looks, what's true, and what that means or what to do. */
function describeState(): [Look, string, string?] {
  const { live, approvedAt } = state.post;
  const who = mayPublish ? "you" : OWNER;
  if (clash)
    return ["waiting", "Someone else changed this draft.", "Choose which version to keep."];
  if (isUnsaved)
    return ["waiting", "Your last changes aren’t saved yet.", "Readers can’t see them."];
  if (isOut()) {
    return justPublished
      ? ["live", "It’s live."]
      : ["live", "This is live.", "No changes waiting."];
  }
  if (changedBy) {
    return ["waiting", `${changedBy} just changed this.`, "Not published yet."];
  }
  if (approvedAt) return ["approved", "Approved.", "Claude can publish this version."];
  const missing = state.blockers.join(" ");
  if (live) {
    const changes = state.changes === 1 ? "1 change is" : `${state.changes} changes are`;
    const detail = ["Readers still see the old version.", missing].filter(Boolean).join(" ");
    return ["waiting", `${changes} waiting for ${who}.`, detail];
  }
  const place = mayPublish ? "your" : "the";
  if (state.isReady)
    return ["waiting", `This draft is ready for ${who}.`, `It isn’t on ${place} site yet.`];
  if (state.needsYou)
    return ["waiting", "This draft is waiting for you.", `To publish it: ${missing}`];
  return ["draft", "This draft isn’t ready yet.", missing];
}

function showState() {
  const [look, headline, detail = ""] = describeState();
  const { live } = state.post;
  const hadFocus = bar.contains(document.activeElement);
  bar.dataset.look = look;
  bar.classList.toggle("just-published", justPublished);
  // Only when they differ, so that a screen reader doesn't repeat them after every save.
  if (find("#headline").textContent !== headline) {
    // A phone leaves out "for you", so that the words fit beside the button.
    const [start, end] = headline.split(" for you");
    const extra = end === undefined ? [] : [make("span", { className: "roomy" }, " for you"), end];
    find("#headline").replaceChildren(start, ...extra);
  }
  if (find("#detail").textContent !== detail) find("#detail").textContent = detail;

  find("#detail").toggleAttribute(
    "data-spare",
    look === "live" ||
      (look === "waiting" && live !== null && state.isReady && !changedBy && !clash),
  );
  publish.hidden = !mayPublish || clash || isOut();
  publish.disabled = !state.isReady;
  find("#see-changes").hidden = clash || changedBy !== null || !live || isOut();
  find("#fix").hidden =
    clash || isOut() || !state.blockers.some((text) => /address|description/.test(text));
  const view = find<HTMLAnchorElement>("#view");
  view.hidden = !live || !isOut();
  if (live) view.href = `/blog/${live.slug}/`;
  find("#undo-publish").hidden = !justPublished;
  // The button I pressed may be gone, and a keyboard would lose its place.
  if (hadFocus && !document.activeElement?.checkVisibility()) bar.focus();
}

/** Replaces everything on screen with what's saved, after Claude or the history changed it. */
function load(next: PostState) {
  const { post } = next;
  title.value = post.title;
  slug.value = post.slug;
  description.value = post.description;
  editor.commands.setContent(post.body, { contentType: "markdown", emitUpdate: false });
  slugFollowsTitle = !post.live && post.slug === slugify(post.title);
  saved = { ...post, body: editor.getMarkdown() };
  clash = false;
  find("#clash").hidden = true;
  show(next);
  preview.update();
}

/** Roughly how a search engine would list the post. */
function showSearchResult() {
  find("#result-title").textContent = title.value || "Untitled";
  const { live } = state.post;
  find("#moving").hidden = !live || slugify(slug.value) === live.slug;
  find("#result-address").textContent = `${DOMAIN} › blog › ${slug.value || "…"}`;
  find("#result-description").textContent = description.value || "Add a description below.";
  const body = editor.getMarkdown();
  find("#words").textContent = `${countWords(body).toLocaleString()} words, ${readingTime(body)}`;
}

/** Highlights what's different from an older copy, or stops. */
function compare(from: Text | null, title = "") {
  find("#comparing").hidden = !from;
  preview.compare(from);
  if (!from) return;
  find("#compared").textContent = title;
  const isMoving = from.slug !== slug.value;
  find("#moved").textContent = isMoving ? `Address: ${from.slug} → ${slug.value}` : "";
  if (find("#panes").dataset.view === "write") setView(isSmall() ? "preview" : "split");
}

const byline = ({ editedBy }: Draft) => (editedBy === myName ? "You" : (editedBy ?? "Someone"));

/** Instead of publishing something I haven't seen: shows what's new, and waits for another press. */
function showUnseen(before: Text) {
  changedBy = byline(state.post);
  arrival = { before, at: 0 };
  showState();
  compare(before, `What ${changedBy === "You" ? "you" : changedBy} just changed`);
}

const isTooSoon = () => arrival !== null && Date.now() - arrival.at < TOO_SOON;

/** Publishes what's on screen, and nothing else. */
async function publishNow() {
  if (isTooSoon()) return showUnseen(arrival!.before);
  const before = onScreen();
  try {
    show(await call<PostState>("POST", `${path}/publish`, { version: state.version }));
  } catch (error) {
    // The usual reason is that Claude changed it in the last few seconds.
    const newer = await call<PostState>("GET", path);
    if (newer.version === state.version) throw error;
    load(newer);
    if (await countChanges(before, onScreen())) return showUnseen(before);
    // It's the same text. Either it was approved in another window, or it did get published and only
    // the answer was lost.
    if (!isOut()) return publishNow();
  }
  justPublished = true;
  changedBy = arrival = null;
  compare(null);
  showState();
}

/** Shows Claude's changes as they arrive, unless I'm in the middle of something. */
async function checkForChanges() {
  if (document.hidden || busy || clash || hasChanges()) return;
  const next = await call<PostState>("GET", path);
  if (next.version === state.version || busy || hasChanges()) return;
  const cursor = editor.state.selection.from;
  const before = onScreen();
  load(next);
  // Approving it in another window gives it a new version too, with nothing new to read.
  if (!(await countChanges(before, onScreen()))) return;
  arrival = { before, at: Date.now() };
  editor.commands.setTextSelection(Math.min(cursor, editor.state.doc.content.size));
  if (next.post.note) find("#note").scrollIntoView({ block: "end" });
  const { editedBy } = next.post;
  showToast(editedBy === myName ? "Draft updated" : `${editedBy} updated this draft`);
}

// Buttons

async function addFiles(files: File[]) {
  try {
    for (const file of files) {
      const isVideo = file.type.startsWith("video/");
      say(isVideo ? "Uploading video…" : "Uploading image…");
      const src = await (isVideo ? uploadVideo : uploadImage)(file);
      editor.chain().focus().setImage({ src }).run();
    }
  } catch (error) {
    showError(error);
  }
}

async function openHistory() {
  const { copies } = await call<{ copies: { at: string; editedBy: string }[] }>(
    "GET",
    `${path}/history`,
  );
  const rows = copies.map(({ at, editedBy }) => {
    const button = make("button", { type: "button", className: "plain" }, "Bring back");
    button.addEventListener("click", () =>
      afterSaving(async () => {
        load(await call<PostState>("POST", `${path}/restore`, { version: state.version, at }));
        history.close();
        showToast("Brought back. What you had is in the history too.");
      }),
    );
    return make(
      "li",
      {},
      make("span", {}, `${editedBy === myName ? "Your" : `${editedBy}’s`} version, ${timeAgo(at)}`),
      button,
    );
  });
  find("#copies").replaceChildren(...rows);
  find("#no-copies").hidden = rows.length > 0;
  history.showModal();
}

function connectButtons() {
  title.addEventListener("input", () => {
    if (slugFollowsTitle) slug.value = slugify(title.value);
    changed();
  });
  title.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    editor.commands.focus("start");
  });
  slug.addEventListener("input", () => {
    slugFollowsTitle = false;
    changed();
  });
  slug.addEventListener("blur", () => (slug.value = slugify(slug.value)));
  description.addEventListener("input", changed);

  const picker = find<HTMLInputElement>("#image-file");
  find("#image-button").addEventListener("click", () => picker.click());
  picker.addEventListener("change", async () => {
    await addFiles([...(picker.files ?? [])]);
    picker.value = "";
  });

  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-view]")) {
    button.addEventListener("click", () => setView(button.dataset.view!));
  }
  for (const button of document.querySelectorAll<HTMLButtonElement>("[data-device]")) {
    button.addEventListener("click", () => {
      preview.setDevice(button.dataset.device as Device);
      press("[data-device]", button);
    });
  }

  find("#dismiss").addEventListener("click", () =>
    afterSaving(async () => {
      show(await call<PostState>("PUT", path, { version: state.version, changes: { note: "" } }));
    }),
  );
  find("#use-newer").addEventListener("click", async () => {
    try {
      load(await call<PostState>("GET", path));
    } catch (error) {
      showError(error);
    }
  });
  find("#keep-mine").addEventListener("click", async () => {
    try {
      show(await call<PostState>("GET", path));
      saved = state.post; // so that everything of mine that differs gets saved over it
      clash = false;
      find("#clash").hidden = true;
      await save();
    } catch (error) {
      showError(error);
    }
  });

  find("#open-history").addEventListener("click", () => afterSaving(openHistory));
  for (const opener of ["#open-settings", "#fix"]) {
    find(opener).addEventListener("click", () => settings.showModal());
  }
  for (const dialog of [settings, history]) {
    for (const button of dialog.querySelectorAll(".close")) {
      button.addEventListener("click", () => dialog.close());
    }
  }
  // Under its button, wherever that is.
  more.addEventListener("beforetoggle", () => {
    const { bottom, right } = find("#open-more").getBoundingClientRect();
    more.style.top = `${bottom + 6}px`;
    more.style.right = `${document.documentElement.clientWidth - right}px`;
  });
  more.addEventListener("click", () => more.hidePopover());

  publish.addEventListener("click", async () => {
    if (publish.ariaDisabled) return;
    publish.ariaDisabled = "true"; // and not disabled, which would lose a keyboard's place
    publish.textContent = "Publishing…";
    await afterSaving(publishNow);
    publish.textContent = "Publish now";
    publish.ariaDisabled = null;
  });
  find("#undo-publish").addEventListener("click", () =>
    afterSaving(async () => {
      if (!justPublished) return; // what I had just typed was saved first
      const isBack = await call<PostState>("POST", `${path}/undo`, { version: state.version });
      show(isBack);
      showToast(
        isBack.post.live
          ? "Undone. Readers see the version from before again."
          : "Undone. It’s off your site, and still here as a draft.",
      );
    }),
  );
  find("#see-changes").addEventListener("click", async () => {
    try {
      compare(await call<Text>("GET", `${path}/live`), "What’s new since the live version");
    } catch (error) {
      showError(error);
    }
  });
  find("#next-change").addEventListener("click", () => preview.nextChange());
  find("#stop-comparing").addEventListener("click", () => {
    changedBy = null;
    compare(null);
    showState();
  });
  approve.addEventListener("click", () =>
    afterSaving(async () => {
      if (isTooSoon()) return showUnseen(arrival!.before);
      approve.disabled = true;
      try {
        show(await call<PostState>("POST", `${path}/approve`, { version: state.version }));
      } catch (error) {
        approve.disabled = false;
        throw error;
      }
    }),
  );
  find("#unpublish").addEventListener("click", () =>
    afterSaving(async () => {
      if (!confirm("Take this post off the site? Links to it will stop working.")) return;
      show(await call<PostState>("POST", `${path}/unpublish`, { version: state.version }));
    }),
  );

  addEventListener("keydown", (event) => {
    if (event.key !== "s" || !(event.metaKey || event.ctrlKey)) return;
    event.preventDefault();
    save();
  });
  addEventListener("online", save); // what I typed while the connection was down
  addEventListener("beforeunload", (event) => {
    if (hasChanges()) event.preventDefault();
  });
}

const isSmall = () => matchMedia("(width < 900px)").matches;

function setView(view: string) {
  find("#panes").dataset.view = view;
  press("[data-view]", find(`button[data-view="${view}"]`));
}

const press = (group: string, pressed: HTMLElement) => {
  for (const button of document.querySelectorAll(`button${group}`)) {
    button.setAttribute("aria-pressed", String(button === pressed));
  }
};

async function start() {
  const [first, account] = await Promise.all([
    call<PostState>("GET", path),
    call<SignedIn>("GET", "account"),
  ]);
  myName = account.me.name;
  mayPublish = account.me.role !== "writer";
  isMine = account.me.role === "owner";
  find<HTMLAnchorElement>("#ask-claude").href = askClaude(
    `Work with me on a draft for ${DOMAIN}. Read it with get_post (id ${id}), then tell me what you'd improve before you change anything.`,
  );
  editor = createEditor({
    onChange: changed,
    onFiles: addFiles,
    chooseImage: () => find("#image-file").click(),
  });
  preview = createPreview(id, editor, onScreen);
  load(first);
  connectButtons();
  find("#panes").hidden = false;
  bar.hidden = false;
  setView(isSmall() ? "write" : "split");
  if (isSmall()) preview.setDevice("phone");
  if (!first.post.title) title.focus();
  setInterval(() => checkForChanges().catch(showError), CHECK_EVERY);
}

start().catch(showError);
