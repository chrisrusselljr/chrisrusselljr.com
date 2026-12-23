/** The menu that opens when I type "/" on an empty line. */
import { Extension } from "@tiptap/core";
import { Suggestion } from "@tiptap/suggestion";
import { make } from "../api";
import { BLOCKS, type Block } from "./blocks";

type Item = Pick<Block, "label"> & Partial<Block>;

export const slashMenu = (chooseImage: () => void) =>
  Extension.create({
    name: "slashMenu",

    addProseMirrorPlugins() {
      const image: Item = { label: "Image" };
      const items = [image, ...BLOCKS.filter((block) => !block.inline)];

      return [
        Suggestion<Item, Item>({
          editor: this.editor,
          char: "/",
          startOfLine: true,
          items: ({ query }) =>
            items.filter(({ label }) => label.toLowerCase().includes(query.toLowerCase())),
          command: ({ editor, range, props }) => {
            const chain = editor.chain().focus().deleteRange(range);
            if (props.run) props.run(chain).run();
            else {
              chain.run();
              chooseImage();
            }
          },
          render: () => {
            const menu = make("div", { className: "slash-menu" });
            menu.setAttribute("role", "listbox");
            let shown: Item[] = [];
            let choose: (item: Item) => void;
            let at = 0;

            const draw = () => {
              menu.hidden = shown.length === 0;
              menu.replaceChildren(
                ...shown.map((item, index) => {
                  const option = make("div", { textContent: item.label });
                  option.setAttribute("role", "option");
                  option.setAttribute("aria-selected", String(index === at));
                  option.addEventListener("mousedown", (event) => {
                    event.preventDefault(); // keeps the cursor in the text
                    choose(item);
                  });
                  return option;
                }),
              );
              menu.children[at]?.scrollIntoView({ block: "nearest" });
            };

            const place = (box: DOMRect | null | undefined) => {
              if (!box) return;
              const fitsBelow = box.bottom + menu.offsetHeight + 12 < innerHeight;
              menu.style.left = `${box.left}px`;
              menu.style.top = `${fitsBelow ? box.bottom + 6 : box.top - menu.offsetHeight - 6}px`;
            };

            return {
              onStart: ({ items, command, clientRect }) => {
                [shown, choose, at] = [items, command, 0];
                document.body.append(menu);
                draw();
                place(clientRect?.());
              },
              onUpdate: ({ items, command, clientRect }) => {
                [shown, choose, at] = [items, command, 0];
                draw();
                place(clientRect?.());
              },
              onKeyDown: ({ event }) => {
                if (!shown.length) return false;
                if (event.key === "ArrowDown") at = (at + 1) % shown.length;
                else if (event.key === "ArrowUp") at = (at + shown.length - 1) % shown.length;
                else if (event.key === "Enter") {
                  choose(shown[at]);
                  return true;
                } else return false;
                draw();
                return true;
              },
              onExit: () => menu.remove(),
            };
          },
        }),
      ];
    },
  });
