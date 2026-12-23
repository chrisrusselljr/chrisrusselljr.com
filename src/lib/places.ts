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
}

export const PLACES: Place[] = [
  {
    id: "hacker-news",
    name: "Hacker News",
    post: "https://news.ycombinator.com/submit",
    rule: "Start the title with “Show HN:”. Write everything yourself, because AI-written text isn’t allowed.",
    hosts: ["news.ycombinator.com"],
  },
  {
    id: "product-hunt",
    name: "Product Hunt",
    post: "https://www.producthunt.com/posts/new",
    rule: "Ask people what they think, never for upvotes.",
    hosts: ["producthunt.com"],
  },
  {
    id: "r-localllama",
    name: "r/LocalLLaMA",
    post: "https://www.reddit.com/r/LocalLLaMA/submit",
    rule: "Say that you made it, and write the post yourself. Mostly AI-written ones are removed.",
    hosts: [],
  },
  {
    id: "reddit",
    name: "Reddit",
    post: "https://www.reddit.com/submit",
    rule: "Every subreddit has its own rules about sharing your work, so read them first.",
    hosts: ["reddit.com"],
  },
  {
    id: "youtube",
    name: "YouTube",
    post: "https://studio.youtube.com",
    rule: "Put the link in the first line of the description.",
    hosts: ["youtube.com", "youtu.be"],
  },
  {
    id: "x",
    name: "X",
    post: "https://x.com/compose/post",
    rule: "Lead with the video or a picture.",
    hosts: ["x.com", "twitter.com", "t.co"],
  },
  {
    id: "linkedin",
    name: "LinkedIn",
    post: "https://www.linkedin.com/feed/",
    rule: "One post about why you made it is enough.",
    hosts: ["linkedin.com", "lnkd.in"],
  },
  {
    id: "github",
    name: "GitHub",
    post: "https://github.com",
    rule: "Put the link in the readme and in the repository’s description.",
    hosts: ["github.com"],
  },
];

/** The place that a visit's source belongs to, whether that's a link's tag or a site's address. */
export const placeOf = (source: string) =>
  PLACES.find(
    ({ id, hosts }) =>
      id === source || hosts.some((host) => source === host || source.endsWith(`.${host}`)),
  );
