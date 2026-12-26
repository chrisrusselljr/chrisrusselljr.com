/** Where a post's share buttons go, so that the page and the count of shares can't disagree. */
export const SHARE_ON = {
  linkedin: "https://www.linkedin.com/sharing/share-offsite/",
  x: "https://x.com/intent/post",
};

/** What the buttons that aren't links to another site are counted as. */
export const SHARE_BUTTONS = { copy: "copy-link", email: "share-email", more: "share-more" };

/** What src/scripts/count.ts calls a link: its address, without the "https://www." */
const nameOf = (address: string) => address.replace(/^https:\/\/(www\.)?/, "");

const SHARES = new Set([...Object.values(SHARE_ON).map(nameOf), ...Object.values(SHARE_BUTTONS)]);

/** Whether something that was clicked is one of those buttons. */
export const isShare = (click: string) => SHARES.has(click);
