/** One place to post a launch: its link, its rules, and the post that's prepared for it. */
import type { Prepared } from "../../../netlify/lib/launches/launches";
import type { LaunchReport } from "../../../netlify/lib/launches/report";
import { lengthAt, type Place, PLACES } from "../../lib/places";
import { showToast } from "../../scripts/toast";
import { call, make } from "../api";

/** The ones I've unfolded, so they stay that way when the numbers change. */
const unfolded = new Set<string>();

export function postRow(launch: LaunchReport, id: string, url: string) {
  const place = PLACES.find((place) => place.id === id)!;
  const open = make(
    "a",
    {
      className: "button plain",
      href: place.post,
      target: "_blank",
      ariaLabel: `Open ${place.name}`,
    },
    "Open",
  );
  const link = copyButton("Copy link", `link for ${place.name}`, () => url);
  return make(
    "li",
    {},
    make("div", {}, make("strong", {}, place.name), make("small", {}, place.rule)),
    make("div", { className: "go" }, link, open),
    preparedPost(launch, place),
  );
}

/** What's prepared, which I can change here. It saves whenever I leave a box. */
function preparedPost(launch: LaunchReport, place: Place) {
  const post: Prepared | undefined = launch.posts[place.id];
  const key = `${launch.id}/${place.id}`;
  const state = make("small", { role: "status" });
  const describe = () => {
    const { title, text } = launch.posts[place.id] ?? {};
    if (title || text) return "Your post";
    return place.postsByHand ? "Your post, for you to write" : "Your post, not written yet";
  };
  const heading = make("summary", {}, describe());

  let saving = Promise.resolve();
  const save = (changes: Partial<Pick<Prepared, "title" | "text">>) => {
    // One at a time, because each one has to name the save before it.
    saving = saving.then(async () => {
      state.textContent = "Saving…";
      try {
        const before = launch.posts[place.id];
        const { savedAt } = await call<{ savedAt: string }>("PUT", "launches", {
          launch: launch.id,
          place: place.id,
          replaces: before?.savedAt,
          ...changes,
        });
        const empty = { title: "", text: "", notes: "", video: "", pictures: [] };
        launch.posts[place.id] = { ...empty, ...before, ...changes, savedAt };
        state.textContent = "Saved";
        heading.textContent = describe();
      } catch (error) {
        state.textContent = "Not saved";
        showToast((error as Error).message, { isProblem: true });
      }
    });
  };

  const { title, text } = place;
  const details = make(
    "details",
    { className: "fold", open: unfolded.has(key) },
    heading,
    ...(post?.notes ? [make("p", { className: "notes" }, post.notes)] : []),
    ...(title ? [box("input", place, title, post?.title, (value) => save({ title: value }))] : []),
    box("textarea", place, text, post?.text, (value) => save({ text: value })),
    ...(post ? media(post, place) : []),
    state,
  );
  details.addEventListener("toggle", () =>
    details.open ? unfolded.add(key) : unfolded.delete(key),
  );
  return details;
}

function box(
  kind: "input" | "textarea",
  place: Place,
  { name, max }: Place["text"],
  value = "",
  save: (value: string) => void,
) {
  const field = document.createElement(kind);
  field.value = value;
  field.placeholder = place.postsByHand ? "In your own words" : "";
  if (field instanceof HTMLTextAreaElement) field.rows = value.length > 300 ? 12 : 4;
  const count = make("small");
  const showCount = () => {
    const length = lengthAt(place, field.value.trim());
    count.textContent = `${length.toLocaleString("en-US")} of ${max.toLocaleString("en-US")}`;
    count.classList.toggle("over", length > max);
  };
  showCount();
  field.addEventListener("input", showCount);
  field.addEventListener("change", () => save(field.value.trim()));
  const copy = copyButton("Copy", `${name.toLowerCase()} for ${place.name}`, () => field.value);
  return make(
    "div",
    { className: "part" },
    make("label", {}, name, field),
    make("div", {}, count, copy),
  );
}

/** Each opens in full, and saves as a file that every place takes. */
function media({ video, pictures }: Prepared, { name }: Place) {
  if (!video && !pictures.length) return [];
  const files = pictures.map((src, index) => {
    const what = `picture ${index + 1} for ${name}`;
    const save = make("button", { type: "button", className: "quiet", ariaLabel: `Save ${what}` });
    save.append("Save");
    save.addEventListener("click", () => savePng(src));
    const image = make("img", { src, alt: `Picture ${index + 1}`, loading: "lazy" });
    return make("li", {}, make("a", { href: src, target: "_blank" }, image), save);
  });
  if (video) {
    const film = make("video", { src: video, controls: true, muted: true, preload: "none" });
    film.poster = video.replace(/\.mp4$/, ".webp");
    film.ariaLabel = `Video for ${name}`;
    const save = make("a", { href: video, download: "", ariaLabel: `Save the video for ${name}` });
    save.append("Save");
    files.unshift(make("li", {}, film, save));
  }
  return [make("ul", { className: "media" }, ...files)];
}

/** Not every place takes WebP, so a picture is saved as PNG. */
async function savePng(src: string) {
  try {
    const image = Object.assign(new Image(), { src });
    await image.decode();
    const canvas = make("canvas", { width: image.naturalWidth, height: image.naturalHeight });
    canvas.getContext("2d")!.drawImage(image, 0, 0);
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done));
    const href = URL.createObjectURL(blob!);
    const name = src
      .split("/")
      .pop()!
      .replace(/\.\w+$/, ".png");
    make("a", { href, download: name }).click();
    setTimeout(() => URL.revokeObjectURL(href), 10_000);
  } catch {
    showToast("That picture didn’t load. Please try again.", { isProblem: true });
  }
}

function copyButton(label: string, what: string, read: () => string) {
  const button = make("button", { type: "button", ariaLabel: `Copy ${what}` }, label);
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(read());
      showToast(`Copied the ${what}.`);
    } catch {
      showToast(read(), { isProblem: true }); // it can still be copied by hand
    }
  });
  return button;
}
