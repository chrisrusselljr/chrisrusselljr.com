/** What the toolbar and the "/" menu can do. */
import type { ChainedCommands } from "@tiptap/core";

export interface Block {
  /** Also the name Tiptap uses to say whether it's switched on. */
  name: string;
  label: string;
  run: (chain: ChainedCommands) => ChainedCommands;
  level?: number;
  /** Left out of the "/" menu, because it only makes sense on selected text. */
  inline?: true;
}

export const BLOCKS: Block[] = [
  { name: "heading", label: "Heading", level: 2, run: (c) => c.toggleHeading({ level: 2 }) },
  { name: "heading", label: "Small heading", level: 3, run: (c) => c.toggleHeading({ level: 3 }) },
  { name: "bold", label: "Bold", inline: true, run: (c) => c.toggleBold() },
  { name: "italic", label: "Italic", inline: true, run: (c) => c.toggleItalic() },
  { name: "code", label: "Code", inline: true, run: (c) => c.toggleCode() },
  { name: "bulletList", label: "Bulleted list", run: (c) => c.toggleBulletList() },
  { name: "orderedList", label: "Numbered list", run: (c) => c.toggleOrderedList() },
  { name: "blockquote", label: "Quote", run: (c) => c.toggleBlockquote() },
  { name: "codeBlock", label: "Code block", run: (c) => c.toggleCodeBlock() },
  {
    name: "table",
    label: "Table",
    run: (c) => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }),
  },
  { name: "horizontalRule", label: "Divider", run: (c) => c.setHorizontalRule() },
];
