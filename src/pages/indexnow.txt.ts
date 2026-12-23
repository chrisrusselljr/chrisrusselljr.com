/** Proves to IndexNow that what netlify/lib/posts/announce.ts sends comes from this site. */
import { INDEXNOW_KEY } from "../config";

export const GET = () => new Response(INDEXNOW_KEY);
