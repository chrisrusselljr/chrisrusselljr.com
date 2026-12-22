/** The writing area: rich text on screen, Markdown underneath. */
import { type ChainedCommands, Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import Placeholder from "@tiptap/extension-placeholder";
import { TableKit } from "@tiptap/extension-table";
import { Markdown } from "@tiptap/markdown";
import StarterKit from "@tiptap/starter-kit";
import { find } from "./api";

interface Options {
  body: string;
  onChange: () => void;
  onFiles: (files: File[]) => void;
}

/** Each toolbar button, by the name in its data-command. */
const COMMANDS: Record<string, (chain: ChainedCommands) => ChainedCommands> = {
  heading: (chain) => chain.toggleHeading({ level: 2 }),
  subheading: (chain) => chain.toggleHeading({ level: 3 }),
  bold: (chain) => chain.toggleBold(),
  italic: (chain) => chain.toggleItalic(),
  code: (chain) => chain.toggleCode(),
  bulletList: (chain) => chain.toggleBulletList(),
  orderedList: (chain) => chain.toggleOrderedList(),
  blockquote: (chain) => chain.toggleBlockquote(),
  codeBlock: (chain) => chain.toggleCodeBlock(),
  table: (chain) => chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
  divider: (chain) => chain.setHorizontalRule(),
  undo: (chain) => chain.undo(),
  redo: (chain) => chain.redo(),
};

export function createEditor({ body, onChange, onFiles }: Options) {
  /** Takes over a paste or drop only when it holds image files. */
  const takeImages = (data: DataTransfer | null) => {
    const files = [...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));
    if (files.length) onFiles(files);
    return files.length > 0;
  };

  const editor = new Editor({
    element: find("#body"),
    extensions: [
      StarterKit.configure({
        heading: { levels: [2, 3] },
        link: { openOnClick: false, defaultProtocol: "https" },
        underline: false, // Markdown has no underline, so it would be lost on saving
      }),
      Image,
      TableKit,
      Placeholder.configure({ placeholder: "Start writing…" }),
      Markdown,
    ],
    content: body,
    contentType: "markdown",
    editorProps: {
      attributes: {
        class: "prose",
        "aria-label": "Post",
        role: "textbox",
        "aria-multiline": "true",
      },
      handlePaste: (_view, event) => takeImages(event.clipboardData),
      handleDrop: (_view, event) => takeImages(event.dataTransfer),
    },
    onUpdate: onChange,
  });

  connectToolbar(editor);
  connectDetails(editor);
  return editor;
}

function connectToolbar(editor: Editor) {
  const buttons = document.querySelectorAll<HTMLButtonElement>("[data-command]");
  for (const button of buttons) {
    const run = COMMANDS[button.dataset.command!];
    button.addEventListener("mousedown", (event) => event.preventDefault()); // keeps the cursor
    button.addEventListener("click", () => run(editor.chain().focus()).run());
  }

  editor.on("transaction", () => {
    for (const button of buttons) {
      const name = button.dataset.command!;
      const active =
        name === "heading"
          ? editor.isActive("heading", { level: 2 })
          : name === "subheading"
            ? editor.isActive("heading", { level: 3 })
            : editor.isActive(name);
      button.setAttribute("aria-pressed", String(active));
    }
  });
}

/** The fields under the toolbar, for the selected link or image. */
function connectDetails(editor: Editor) {
  const linkRow = find("#link-row");
  const link = find<HTMLInputElement>("#link");
  const imageRow = find("#image-row");
  const alt = find<HTMLInputElement>("#alt");
  const caption = find<HTMLInputElement>("#caption");

  find("#link-button").addEventListener("click", () => {
    linkRow.hidden = false;
    link.focus();
  });

  const applyLink = () => {
    const chain = editor.chain().focus().extendMarkRange("link");
    const href = link.value.trim();
    // An address typed without https:// would otherwise point inside this site.
    const full = /^(https?:|mailto:|\/|#)/i.test(href) ? href : `https://${href}`;
    if (!href) chain.unsetLink().run();
    else if (editor.state.selection.empty && !editor.isActive("link")) {
      const text = { type: "text", text: href, marks: [{ type: "link", attrs: { href: full } }] };
      chain.insertContent(text).run();
    } else chain.setLink({ href: full }).run();
    // Moves past the link, so that what I type next isn't part of it.
    editor.chain().setTextSelection(editor.state.selection.to).unsetMark("link").run();
    linkRow.hidden = true;
  };
  find("#link-apply").addEventListener("click", applyLink);
  link.addEventListener("keydown", (event) => {
    if (event.key !== "Enter") return;
    event.preventDefault();
    applyLink();
  });

  // Square brackets would end the description early in Markdown.
  const applyImage = () =>
    editor.commands.updateAttributes("image", {
      alt: alt.value.replace(/[[\]]/g, ""),
      title: caption.value || null,
    });
  alt.addEventListener("input", applyImage);
  caption.addEventListener("input", applyImage);

  editor.on("selectionUpdate", () => {
    linkRow.hidden = !editor.isActive("link");
    link.value = editor.getAttributes("link").href ?? "";
    imageRow.hidden = !editor.isActive("image");
    const image = editor.getAttributes("image");
    alt.value = image.alt ?? "";
    caption.value = image.title ?? "";
  });
}
