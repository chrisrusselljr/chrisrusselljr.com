/** Where a launch can be posted. Each gets a link of its own, so the site can tell which one worked. */
export interface Place {
  /** Ends its link, as ?utm_source=<id>. */
  id: string;
  name: string;
  /** Where to post. */
  post: string;
  /** What to know before posting there. */
  rule: string;
  /** Someone who comes from here without the link counts for this place too. */
  hosts: string[];
  /** What a post there is made of, by the names that the place gives them. */
  title?: Field;
  text: Field;
  /** It doesn't allow AI-written posts, so Claude only gives me facts for one. */
  postsByHand?: true;
  /** The same for replies to comments. */
  answersByHand?: true;
}
interface Field {
  name: string;
  /** The most characters it can have. */
  max: number;
}

const ON_REDDIT = { title: { name: "Title", max: 300 }, text: { name: "Text", max: 40_000 } };

export const PLACES: Place[] = [
  {
    id: "hacker-news",
    name: "Hacker News",
    post: "https://news.ycombinator.com/submit",
    rule: "Start the title with “Show HN:”. Write everything yourself, because AI-written text isn’t allowed.",
    hosts: ["news.ycombinator.com"],
    title: { name: "Title", max: 80 },
    text: { name: "Text", max: 4000 },
    postsByHand: true,
    answersByHand: true,
  },
  {
    id: "product-hunt",
    name: "Product Hunt",
    post: "https://www.producthunt.com/posts/new",
    rule: "Ask people what they think, never for upvotes. Write the comments yourself, because AI-written ones aren’t allowed.",
    hosts: ["producthunt.com"],
    title: { name: "Tagline", max: 60 },
    text: { name: "Description", max: 260 },
    answersByHand: true,
  },
  {
    id: "r-claudeai",
    name: "r/ClaudeAI",
    post: "https://www.reddit.com/r/ClaudeAI/submit",
    rule: "Say that you built it with Claude, how Claude helped, and that it’s free. You need more than 100 karma.",
    hosts: [],
    ...ON_REDDIT,
  },
  {
    id: "r-localllm",
    name: "r/LocalLLM",
    post: "https://www.reddit.com/r/LocalLLM/submit",
    rule: "Say that you made it, and link straight to GitHub or the project’s page. At most a tenth of what you post there can be your own work.",
    hosts: [],
    ...ON_REDDIT,
  },
  {
    id: "r-sideproject",
    name: "r/SideProject",
    post: "https://www.reddit.com/r/SideProject/submit",
    rule: "Title it “Name - what it does”. Videos and links work there, but pictures don’t.",
    hosts: [],
    ...ON_REDDIT,
  },
  {
    id: "r-macapps",
    name: "r/macapps",
    post: "https://www.reddit.com/r/macapps/submit",
    rule: "Start the title with “[OS]” if it’s open source. You need 200 karma, an account that’s 60 days old, and their approval first. One post every 30 days.",
    hosts: [],
    ...ON_REDDIT,
  },
  {
    id: "r-localllama",
    name: "r/LocalLLaMA",
    post: "https://www.reddit.com/r/LocalLLaMA/submit",
    rule: "Say that you made it, and write the post yourself. Mostly AI-written posts and code aren’t allowed, so ask the moderators first if Claude wrote yours.",
    hosts: [],
    ...ON_REDDIT,
    postsByHand: true,
    answersByHand: true,
  },
  {
    id: "reddit",
    name: "Reddit",
    post: "https://www.reddit.com/submit",
    rule: "For any other subreddit. Each has its own rules about sharing your work, so read them first.",
    hosts: ["reddit.com"],
    ...ON_REDDIT,
  },
  {
    id: "youtube",
    name: "YouTube",
    post: "https://studio.youtube.com",
    rule: "Put the link in the first line of the description.",
    hosts: ["youtube.com", "youtu.be"],
    title: { name: "Title", max: 100 },
    text: { name: "Description", max: 5000 },
  },
  {
    id: "x",
    name: "X",
    post: "https://x.com/compose/post",
    rule: "Lead with the video or a picture.",
    hosts: ["x.com", "twitter.com", "t.co"],
    text: { name: "Post", max: 280 },
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    post: "https://www.linkedin.com/feed/",
    rule: "One post about why you made it is enough.",
    hosts: ["linkedin.com", "lnkd.in"],
    text: { name: "Post", max: 3000 },
  },
  {
    id: "github",
    name: "GitHub",
    post: "https://github.com",
    rule: "Put the link in the readme and in the repository’s description.",
    hosts: ["github.com"],
    text: { name: "Description", max: 350 },
  },
];

/** The place that a visit's source belongs to, whether that's a link's tag or a site's address. */
export const placeOf = (source: string) =>
  PLACES.find(
    ({ id, hosts }) =>
      id === source || hosts.some((host) => source === host || source.endsWith(`.${host}`)),
  );

/** How long a place says some text is. X counts every link as 23 characters. */
export const lengthAt = ({ id }: Place, text: string) =>
  [...(id === "x" ? text.replace(/https?:\/\/\S+/g, "x".repeat(23)) : text)].length;

/** The place that an address is at. A subreddit with its own entry comes before Reddit as a whole. */
export function placeAt(address: string) {
  const { hostname, pathname } = new URL(address);
  const subreddit = pathname.match(/^\/r\/\w+/)?.[0].toLowerCase();
  const place = placeOf(hostname.replace(/^www\./, ""));
  if (place?.id !== "reddit" || !subreddit) return place;
  const isThere = ({ post }: Place) =>
    new URL(post).pathname.toLowerCase().startsWith(`${subreddit}/`);
  return PLACES.find(isThere) ?? place;
}
