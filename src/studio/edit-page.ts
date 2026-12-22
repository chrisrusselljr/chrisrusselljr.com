/** Runs the edit page: loads a post, saves it as I type, and publishes it. */
import type { Editor } from "@tiptap/core";
import { call, type Draft, find, make, type PostState } from "./api";
import { createEditor } from "./editor";
import { uploadImage } from "./images";

const SAVE_DELAY = 1000;

const id = new URLSearchParams(location.search).get("id") ?? "";
const path = `posts/${encodeURIComponent(id)}`;

const title = find<HTMLTextAreaElement>("#title");
const slug = find<HTMLInputElement>("#slug");
const description = find<HTMLTextAreaElement>("#description");
const status = find("#status");
const publish = find<HTMLButtonElement>("#publish");
const unpublish = find<HTMLButtonElement>("#unpublish");

let editor: Editor;
let state: PostState;
let timer: number | undefined;
/** Saves run one at a time, because each needs the version the last one returned. */
let queue: Promise<unknown> = Promise.resolve();
/** Until I type an address myself, it follows the title. */
let slugFollowsTitle = false;
/** Set after a clash, when saving again would only fail again. */
let stopped = false;

const slugify = (text: string) =>
  text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f'’]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .slice(0, 80)
    .replace(/^-|-$/g, "");

/** What's on screen that hasn't been saved. */
function changes() {
  const now = {
    title: title.value.trim(),
    slug: slug.value,
    description: description.value.trim(),
    body: editor.getMarkdown(),
  };
  const keys = Object.keys(now) as (keyof typeof now)[];
  return Object.fromEntries(
    keys.filter((key) => now[key] !== saved[key]).map((key) => [key, now[key]]),
  );
}
/** The fields as last saved. The body is as the editor writes it, so that opening a post isn't a change. */
let saved: Pick<Draft, "title" | "slug" | "description" | "body">;

function save() {
  clearTimeout(timer);
  timer = undefined;
  queue = queue
    .catch(() => {}) // the save that failed has already said so
    .then(async () => {
      const changed = changes();
      if (stopped || !Object.keys(changed).length) return;
      status.textContent = "Saving…";
      try {
        show(await call<PostState>("PUT", path, { version: state.version, changes: changed }));
        saved = { ...saved, ...changed };
      } catch (error) {
        stopped = (error as Error).message.includes("somewhere else");
        throw error;
      }
    });
  queue.catch(showError);
  return queue;
}

function saveSoon() {
  if (stopped) return;
  status.textContent = "Not saved yet";
  clearTimeout(timer);
  timer = window.setTimeout(save, SAVE_DELAY);
}

const showError = (error: unknown) => {
  status.textContent = (error as Error).message;
};

/** Updates everything around the text. The text itself is left alone. */
function show(next: PostState) {
  state = next;
  const { live } = state.post;
  status.textContent = !live
    ? "Draft saved"
    : state.edited
      ? "Saved, not on the site yet"
      : "On the site";
  publish.textContent = live ? "Publish changes" : "Publish";
  publish.disabled = state.blockers.length > 0 || (live !== null && !state.edited);
  unpublish.hidden = !live;
  slug.readOnly = live !== null;

  const view = find<HTMLAnchorElement>("#view");
  view.hidden = !live;
  if (live) view.href = `/blog/${live.slug}/`;

  const item = (text: string) => make("li", { textContent: text });
  find("#blockers").replaceChildren(...state.blockers.map(item));
  find("#suggestions").replaceChildren(...state.suggestions.map(item));
  find("#checks").hidden = !state.blockers.length && !state.suggestions.length;
}

async function addImages(files: File[]) {
  try {
    for (const file of files) {
      status.textContent = "Uploading image…";
      const src = await uploadImage(file);
      editor.chain().focus().setImage({ src }).run();
    }
  } catch (error) {
    showError(error);
  }
}

/** Runs a button's action after any unsaved typing has been saved. */
async function afterSaving(action: () => Promise<void>) {
  try {
    await save();
    if (!stopped) await action();
  } catch (error) {
    showError(error);
  }
}

async function start() {
  state = await call<PostState>("GET", path);
  const { post } = state;
  title.value = post.title;
  slug.value = post.slug;
  description.value = post.description;
  slugFollowsTitle = !post.live && post.slug === slugify(post.title);
  editor = createEditor({ body: post.body, onChange: saveSoon, onFiles: addImages });
  saved = { ...post, body: editor.getMarkdown() };
  show(state);
  find("#editor").hidden = false;
  if (!post.title) title.focus();
}

title.addEventListener("input", () => {
  if (slugFollowsTitle) slug.value = slugify(title.value);
  saveSoon();
});
title.addEventListener("keydown", (event) => {
  if (event.key !== "Enter") return;
  event.preventDefault();
  editor.commands.focus("start");
});
slug.addEventListener("input", () => {
  slugFollowsTitle = false;
  saveSoon();
});
slug.addEventListener("blur", () => {
  slug.value = slugify(slug.value);
  saveSoon();
});
description.addEventListener("input", saveSoon);

const picker = find<HTMLInputElement>("#image-file");
find("#image-button").addEventListener("click", () => picker.click());
picker.addEventListener("change", async () => {
  await addImages([...(picker.files ?? [])]);
  picker.value = "";
});

find("#preview").addEventListener("click", () =>
  afterSaving(async () => location.assign(`/studio/preview/${id}/`)),
);
publish.addEventListener("click", () =>
  afterSaving(async () => {
    status.textContent = "Publishing…";
    show(await call<PostState>("POST", `${path}/publish`, { version: state.version }));
  }),
);
unpublish.addEventListener("click", () =>
  afterSaving(async () => {
    if (!confirm("Take this post off the site? Links to it will stop working.")) return;
    show(await call<PostState>("POST", `${path}/unpublish`, { version: state.version }));
  }),
);

addEventListener("beforeunload", (event) => {
  if (editor && Object.keys(changes()).length) event.preventDefault();
});

start().catch(showError);
