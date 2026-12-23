/**
 * Which Google account a note or a reply came from, so that its writer can be told apart from
 * someone with the same name.
 *
 *   owners/<account>/<id>    empty. The key says it all
 *
 * The account is Google's own number for it, which never changes, unlike a name or an email. It's
 * kept apart from notes and replies for the same reason as the addresses in lib/visitors/addresses.ts: so
 * that nothing that reads those can show it by mistake.
 */
import type { getStore } from "@netlify/blobs";

type Store = ReturnType<typeof getStore>;

const PREFIX = "owners/";

export function openOwners(store: Store) {
  return {
    async keepOwner(id: string, account: string) {
      await store.set(`${PREFIX}${account}/${id}`, "");
    },

    async forgetOwner(id: string) {
      const { blobs } = await store.list({ prefix: PREFIX });
      const theirs = blobs.filter(({ key }) => key.endsWith(`/${id}`));
      await Promise.all(theirs.map(({ key }) => store.delete(key)));
    },

    /** Everything an account has written here. */
    async listOwned(account: string) {
      const prefix = `${PREFIX}${account}/`;
      const { blobs } = await store.list({ prefix });
      return blobs.map(({ key }) => key.slice(prefix.length));
    },
  };
}
