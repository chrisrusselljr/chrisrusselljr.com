/** Everything a post can hold. Anything else in its Markdown is lost when it's saved in the studio. */
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";

export const FORMATS = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    link: { openOnClick: false, defaultProtocol: "https" },
    underline: false, // Markdown has no underline, so it would be lost on saving
  }),
  Image,
  TableKit,
];
