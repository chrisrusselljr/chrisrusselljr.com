/** Everything a post can hold. Anything else in its Markdown is lost when it's saved in the studio. */
import TiptapImage from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table";
import StarterKit from "@tiptap/starter-kit";
import { posterOf } from "../../../netlify/lib/posts/images.ts";

/** In Markdown a video is written like an image. While writing, its poster stands in for it. */
const Image = TiptapImage.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      src: {
        default: null,
        parseHTML: (element) => element.dataset.video ?? element.getAttribute("src"),
        renderHTML: ({ src }) =>
          src?.endsWith(".mp4") ? { src: posterOf(src), "data-video": src } : { src },
      },
    };
  },
});

export const FORMATS = [
  StarterKit.configure({
    heading: { levels: [2, 3] },
    link: { openOnClick: false, defaultProtocol: "https" },
    underline: false, // Markdown has no underline, so it would be lost on saving
  }),
  Image,
  TableKit,
];
