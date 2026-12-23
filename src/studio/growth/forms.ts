/** The growth page's dialog for numbers that the site can't look up itself. */
import { call, find } from "../api";
import { shortDay } from "../format";
import { readLinkedInExport } from "./linkedin-export";
import { several } from "../format";

const dialog = find<HTMLDialogElement>("#adding");

/** `reload` draws the page again behind the dialog. */
export function listenToForms(reload: () => Promise<void>) {
  onSave("#counts", reload, async (data) => {
    const entries = (["linkedin", "x"] as const).flatMap((network) => {
      const followers = count(data, network);
      return followers === undefined ? [] : [{ network, day: typed(data, "day"), followers }];
    });
    if (!entries.length) throw new Error("Please fill in at least one of them.");
    await call("POST", "growth", { entries });
    return "Saved.";
  });
  onSave("#export", reload, async (data) => {
    const { entries, shares } = await readLinkedInExport(data.get("file") as File);
    await call("POST", "growth", { entries, shares });
    const days = entries.map(({ day }) => day).sort();
    const when = days.length ? ` (${shortDay(days[0])} to ${shortDay(days.at(-1)!)})` : "";
    return `Saved ${several("day", "days")(days.length)}${when} and ${several("post", "posts")(shares.length)}.`;
  });
  onSave("#share", reload, async (data) => {
    const results = Object.fromEntries(
      ["impressions", "reactions", "comments", "reposts"].map((name) => [name, count(data, name)]),
    );
    const [url, day, about, page] = ["url", "day", "about", "page"].map((name) =>
      typed(data, name),
    );
    await call("POST", "growth", { shares: [{ url, day, about, page, results }] });
    return "Saved. Add the same address again later to update it.";
  });

  find("#add").addEventListener("click", () => {
    find("#saved").textContent = "";
    // My own date, unless it's already tomorrow here. The site counts days in UTC.
    const now = new Date();
    const here = new Date(now.getTime() - now.getTimezoneOffset() * 60_000);
    const today = (here < now ? here : now).toISOString().slice(0, 10);
    for (const day of dialog.querySelectorAll<HTMLInputElement>("[type=date]")) {
      day.max = day.defaultValue = today;
    }
    dialog.showModal();
  });
  find("#close").addEventListener("click", () => dialog.close());
}

/** Saves a form, says so in the dialog, and draws the page again behind it. */
function onSave(
  selector: string,
  reload: () => Promise<void>,
  save: (data: FormData) => Promise<string>,
) {
  const form = find<HTMLFormElement>(selector);
  form.addEventListener("submit", async (event) => {
    event.preventDefault();
    const said = find("#saved");
    const button = find<HTMLButtonElement>("button", form);
    button.disabled = true;
    try {
      said.textContent = "Saving…";
      const done = await save(new FormData(form));
      form.reset();
      await reload();
      said.textContent = done;
    } catch (error) {
      said.textContent = (error as Error).message;
    }
    button.disabled = false;
    said.scrollIntoView({ block: "nearest" });
  });
}

const typed = (data: FormData, name: string) => {
  const value = String(data.get(name) ?? "").trim();
  return value === "" ? undefined : value;
};
const count = (data: FormData, name: string) => {
  const value = typed(data, name);
  return value === undefined ? undefined : Number(value);
};
