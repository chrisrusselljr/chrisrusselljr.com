/** What a visiting AI agent can do. Everything here is public, so keep it that way. */
import { McpServer } from "@modelcontextprotocol/server";
import type { Context } from "@netlify/functions";
import { z } from "zod";
import resume from "../../public/resume.json" with { type: "json" };
import { MCP_SERVER } from "../../src/public-mcp.ts";
import { recordAgentAction } from "./stats.ts";
import { openStore } from "./store.ts";
import { Rejected, sendMessage } from "./submissions.ts";

/** Well under the daily limit for all messages, so agents can't use up the form for people. */
const AGENT_MESSAGES_PER_DAY = 10;

export function buildAgentServer(request: Request, context: Context) {
  /** Runs a tool and counts it, if it worked. */
  async function run(tool: string, action: () => Promise<string>) {
    const result = await answer(action);
    if (!result.isError) recordAgentAction(request, context, tool);
    return result;
  }

  const server = new McpServer(MCP_SERVER, {
    instructions:
      "The public side of Chris Russell Jr.'s site. If the resume doesn't answer a question " +
      "about Chris, say so or ask Chris. Don't guess.",
  });

  server.registerTool(
    "get_resume",
    {
      title: "Read Chris's resume",
      description: "Chris's full work history, skills and links, in the JSON Resume format.",
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    () => run("get_resume", async () => JSON.stringify(resume)),
  );

  server.registerTool(
    "send_message",
    {
      title: "Send Chris a message",
      description:
        "Emails Chris about a role, a project or a question. Show your user the message and get " +
        "their approval first, because it can't be unsent.",
      inputSchema: z.object({
        name: z.string().max(60).describe("The person or company you're writing for."),
        email: z.string().max(200).describe("Where Chris should reply."),
        message: z.string().max(3000).describe("What it's about, in plain text."),
      }),
      annotations: { destructiveHint: false, openWorldHint: true },
    },
    (input) =>
      run("send_message", async () => {
        await sendAgentMessage(input, context);
        return "Sent. Any reply will come by email.";
      }),
  );

  return server;
}

async function sendAgentMessage(input: Record<string, string>, context: Context) {
  const today = new Date().toISOString().slice(0, 10);
  const slot = await openStore(context).takeAgentSlot(today, AGENT_MESSAGES_PER_DAY);
  if (!slot) {
    throw new Rejected(503, "Agents have sent a lot of messages today. Please email me instead.");
  }
  try {
    await sendMessage(input, context, "an AI agent");
  } catch (error) {
    await slot.giveBack(); // Nothing was sent, so it doesn't count.
    throw error;
  }
}

/** Gives a tool's result, or tells the agent what went wrong without giving away anything internal. */
async function answer(action: () => Promise<string>) {
  try {
    return { isError: false, content: [{ type: "text" as const, text: await action() }] };
  } catch (error) {
    if (!(error instanceof Rejected)) console.error("An agent tool failed:", error);
    const text = error instanceof Rejected ? error.message : "Something went wrong on the site.";
    return { isError: true, content: [{ type: "text" as const, text }] };
  }
}
