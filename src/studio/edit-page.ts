/** Runs the edit page: loads a post, saves it as I type, and publishes it. */
import type { Editor } from "@tiptap/core";
import { DOMAIN } from "../config";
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

const id = new URLSearchParams(location.search).get("id") ?? "";
const path = `posts/${encodeURIComponent(id)}`;

const title = find<HTMLTextAreaElement>("#title");
const slug = find<HTMLInputElement>("#slug");
const description = find<HTMLTextAreaElement>("#description");
const status = find("#status");
const publish = find<HTMLButtonElement>("#publish");
const approve = find<HTMLButtonElement>("#approve");
const publishing = find<HTMLDialogElement>("#publishing");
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

/** The line in the bar, with a dot: hollow until the post is on the site, and filled in once it is. */
function say(text: string, dot: "busy" | "waiting" | "live" | "none" = "none") {
  status.textContent = text;
  status.dataset.dot = dot;
}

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
      say("Saving…", "busy");
      busy = true;
      try {
        show(await call<PostState>("PUT", path, { version: state.version, changes: changed }));
        saved = { ...saved, ...changed };
      } catch (error) {
        // The usual reason is that Claude saved first. Then I choose which to keep.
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
  say("Typing…", "busy");
  clearTimeout(timer);
  timer = window.setTimeout(save, SAVE_DELAY);
}

async function findClash() {
  const newer = await call<PostState>("GET", path);
  clash = newer.version !== state.version;
  find("#clash").hidden = !clash;
  if (clash) say("Not saved");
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
  state = next;
  find("#problem").textContent = "";
  const { live, note, approvedAt } = state.post;
  const isWaiting = !live || state.edited;
  if (!isWaiting) say("On the site", "live");
  else if (approvedAt) say("Approved, not on the site yet", "waiting");
  else say(live ? "Saved, not on the site yet" : "Draft saved", "waiting");
  publish.textContent = live ? "Publish changes" : "Publish";
  publish.disabled = !mayPublish || state.blockers.length > 0 || (live !== null && !state.edited);
  approve.hidden = !isMine || !isWaiting;
  approve.disabled = Boolean(approvedAt) || state.blockers.length > 0;
  approve.textContent = approvedAt ? "Approved" : "Approve this version";
  find("#approving").hidden = approve.hidden;

  find("#note").hidden = !note;
  find("#note-text").textContent = note ?? "";

  find("#unpublish").hidden = !live || !mayPublish;
  find("#cannot-publish").hidden = mayPublish;
  const view = find<HTMLAnchorElement>("#view");
  view.hidden = !live;
  if (live) view.href = `/blog/${live.slug}/`;

  const items = (messages: string[]) => messages.map((text) => make("li", { textContent: text }));
  find("#blockers").replaceChildren(...items(state.blockers));
  find("#suggestions").replaceChildren(...items(state.suggestions));
  showSearchResult();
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

/** Shows Claude's changes as they arrive, unless I'm in the middle of something. */
async function checkForChanges() {
  if (document.hidden || busy || clash || hasChanges()) return;
  const next = await call<PostState>("GET", path);
  if (next.version === state.version || busy || hasChanges()) return;
  const cursor = editor.state.selection.from;
  load(next);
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
      say(isVideo ? "Uploading video…" : "Uploading image…", "busy");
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
  find("#open-publishing").addEventListener("click", () =>
    afterSaving(async () => publishing.showModal()),
  );
  for (const dialog of [publishing, history]) {
    dialog.querySelector(".close")!.addEventListener("click", () => dialog.close());
  }
  publish.addEventListener("click", () =>
    afterSaving(async () => {
      publish.disabled = true;
      try {
        show(await call<PostState>("POST", `${path}/publish`, { version: state.version }));
      } catch (error) {
        publish.disabled = false; // so that I can try again
        throw error;
      }
      publishing.close();
      status.classList.add("just-published");
      showToast("It’s on your site.", {
        link: { text: "View it", href: `/blog/${state.post.slug}/` },
      });
    }),
  );
  approve.addEventListener("click", () =>
    afterSaving(async () => {
      approve.disabled = true;
      try {
        show(await call<PostState>("POST", `${path}/approve`, { version: state.version }));
      } catch (error) {
        approve.disabled = false;
        throw error;
      }
      showToast("Approved. Claude can publish this version if you ask.");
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
  const isSmall = matchMedia("(width < 900px)").matches;
  setView(isSmall ? "write" : "split");
  if (isSmall) preview.setDevice("phone");
  if (!first.post.title) title.focus();
  setInterval(() => checkForChanges().catch(showError), CHECK_EVERY);
}

start().catch(showError);
