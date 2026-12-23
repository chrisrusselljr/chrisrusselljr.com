/** What I've built, first one first. The pages, the menu's list and the AI tools all read this. */
import type { Project } from "./lib/projects.ts";

export const PROJECTS: Project[] = [
  {
    slug: "local-chat",
    name: "Local Chat",
    tagline: "Your own private AI on your own Mac",
    description:
      "A free, open source Mac app that runs an AI model on your own computer. It needs no account, works offline, and nobody keeps your chats.",
    about: [
      "Local Chat is a Mac app for chatting with an AI model that runs on the Mac itself. It looks at your Mac, suggests one model that fits, and you’re chatting once that has downloaded.",
      "I made it for security testing, because hosted models kept turning down normal questions about my own systems. It’s also good for private code, and for anything you’d rather not upload.",
      "Open a folder and it can read your code, plan a change, edit files and run tests. It asks before every edit and every command, and shows you the diff first. Claude can hand it work too, through MCP.",
    ],
    needs:
      "A Mac with an Apple chip, macOS 13 or newer, and at least 8 GB of memory. The recommended models need 16 GB or more. The first time you open it, macOS asks you to confirm, and [the install steps](https://github.com/chrisrusselljr/local-chat#install) show how.",
    built: [
      "**Three small parts.** A Swift window starts a Python server, which starts llama.cpp, which runs the model on the Mac’s GPU. When the window quits, they all do.",
      "**No packages to install.** The server uses only Python’s standard library, and the interface is plain JavaScript with no framework and no build step.",
      "**Replies keep going.** Each one runs on its own thread, so switching chats or reloading never interrupts it.",
      "**Long chats stay quick.** Reading is the slow part for a local model, so older messages are condensed between replies, in a way that keeps what the model has already read.",
      "**Nothing changes without a yes.** Every edit and command says what it will do and waits for approval, unless you turn that off for a chat. Edited files are backed up first.",
      "**Built with Claude Code.** Claude wrote the code and the tests. I decided what it should do, used it, and said what felt wrong until it didn’t.",
    ],
    repo: "https://github.com/chrisrusselljr/local-chat",
    languages: ["Python", "JavaScript", "Swift"],
    license: "MIT",
    app: { file: "Local-Chat.zip", system: "Mac", requires: "macOS 13 or newer, Apple chip" },
    video: {
      src: "/media/f979bfde-fe9a-4363-b93f-d3d4f6dfd33c-1920x1080.mp4",
      about:
        "A 47-second tour of Local Chat. It answers questions, then plans a bug fix, edits the code and runs the tests.",
      caption: "Local Chat in 47 seconds. There’s no sound.",
      seconds: 47,
      addedAt: "2026-12-23T02:52:35Z",
    },
    pictures: {
      icon: "/images/local-chat-icon.svg",
      cover: {
        src: "/images/local-chat-change.webp",
        width: 1374,
        height: 990,
      },
      chat: {
        src: "/images/local-chat-chat.webp",
        width: 1280,
        height: 914,
        about:
          "Local Chat in light colors, with a short email it wrote in a block that’s easy to copy.",
        caption: "An everyday chat. It wrote this in 13 seconds, on the Mac.",
      },
      work: {
        src: "/images/local-chat-task.webp",
        width: 1280,
        height: 914,
        about:
          "Local Chat in dark colors. It made a plan, found a bug in a Python file, fixed it, and the tests pass.",
        caption: "It planned a fix, changed the file and ran the tests, in just over a minute.",
      },
    },
    startReading: [
      {
        path: "docs/architecture.md",
        why: "how the parts fit together, and the reasons behind them",
      },
      { path: "localchat/engine.py", why: "runs a reply: generate, use tools, repeat" },
      { path: "localchat/history.py", why: "fits a long chat into what the model can hold" },
      { path: "localchat/tools/", why: "files, commands and web search, and how they ask first" },
      { path: "AGENTS.md", why: "how to set it up, test it and change it, written for AI agents" },
    ],
    post: "local-llm-next-to-claude",
  },
];
