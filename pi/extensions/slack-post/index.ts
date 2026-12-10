// Post to Slack as the owner without the "Sent using Pi Slack MCP" line.
//
// Slack's hosted MCP server (mcp.slack.com) adds a context block, "*Sent using*
// <app name>", under what three of its tools post: slack_send_message,
// slack_schedule_message, and slack_complete_file_upload when it shares the file
// in a conversation. The server adds it, so neither the message nor Pi's MCP
// settings can turn it off. Slack's Web API, called with the user token Pi got
// when it signed in to that server, posts the same things as the owner with no
// such block. So this:
//
//   1. registers mcp__slack__slack_post_message (send now, or later with post_at)
//      and mcp__slack__slack_post_file (finish an upload, and share it) in the
//      slack server's namespace;
//   2. blocks the three server tools in a tool_call hook, in any namespace, so
//      they stay unusable even if mcp.json stops hiding them (pi/mcp.json hides
//      them too). Codemode's nested calls go through the same hook.
//
// Example: 09:45, the model shares a PDF in a thread. Before, it called
// slack_complete_file_upload and the reply showed "Sent using Pi Slack MCP".
// Now that call is refused with "use mcp__slack__slack_post_file instead", and
// slack_post_file shares the same file with files.completeUploadExternal.
//
// The token is read from Pi's MCP sign-in store at each call, so a new
// `/mcp login slack` applies at once. Slack's tokens for this app do not expire;
// if one is revoked, the error says to sign in again.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { getAgentDir, type ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const SERVER = "slack";
export const NAMESPACE = `mcp__${SERVER}`;
export const TOOL_NAME = `${NAMESPACE}__slack_post_message`;
export const FILE_TOOL_NAME = `${NAMESPACE}__slack_post_file`;
const SLACK_API = "https://slack.com/api/";
// Pi's MCP extension cuts namespace descriptions to this length.
const MAX_DESCRIPTION_CHARS = 250;
const SIGN_IN = "Run `/mcp login slack` (or `pi mcp login slack` in a shell), then try again.";

/** The server's tools that add the line, and what to use instead. */
export const FOOTER_TOOLS: Record<string, string> = {
  slack_send_message: `${TOOL_NAME}`,
  slack_schedule_message: `${TOOL_NAME} with post_at`,
  slack_complete_file_upload: `${FILE_TOOL_NAME}`,
};
// mcp__<server>__<tool>, with the `_<8 hex>` Pi adds when two names clash.
const FOOTER_TOOL = new RegExp(`^mcp__.+__(${Object.keys(FOOTER_TOOLS).join("|")})(?:_[0-9a-f]{8})?$`);

/** The Slack server tool `toolName` calls when that tool adds the "Sent using" line. */
export function footerTool(toolName: string): string | undefined {
  return FOOTER_TOOL.exec(toolName)?.[1];
}

const DESCRIPTION = [
  `Sends a message to a Slack channel or user as the owner, now or at post_at, with no "Sent using" line under it (the server's slack_send_message and slack_schedule_message add one, so they are blocked). To DM a user, use their user_id as channel_id. Return the message link to the user.`,
  "Message uses standard markdown (**bold**, _italic_, `code`, ~~strikethrough~~, >blockquotes, lists, links, code blocks, tables, headers), up to 12,000 characters.",
  "Thread replies: set thread_ts to the parent message's ts; reply_broadcast=true also posts it to the conversation.",
  "Scheduling: post_at is a Unix time in seconds, in the future and at most 120 days ahead. A scheduled message can't carry files; the owner can see or cancel it under Drafts & sent in Slack.",
  "To share a file, use slack_post_file. Use slack_search_channels to find channel IDs, slack_search_users to find user IDs.",
  "If the user has not reviewed the message, use slack_send_message_draft instead.",
].join("\n");

const PARAMETERS = {
  type: "object",
  properties: {
    channel_id: { type: "string", description: "Channel, group DM or DM ID (C…, G…, D…), or a user ID (U…) to DM that user" },
    message: { type: "string", description: "The message, in standard markdown" },
    thread_ts: { type: "string", description: "Another message's ts value, to reply in its thread" },
    reply_broadcast: { type: "boolean", description: "Also send the thread reply to the conversation" },
    unfurl_app_links: { type: "boolean", description: "Show link previews for the links in the message" },
    post_at: { type: "integer", description: "Send later: Unix time in seconds (future, at most 120 days ahead). Omit to send now" },
  },
  required: ["channel_id", "message"],
  additionalProperties: false,
} as const;

const FILE_DESCRIPTION = [
  `Finishes a file upload started with slack_get_file_upload_url, as the owner, and shares it in channel_id with no "Sent using" line (use this in place of slack_complete_file_upload, which adds one and is blocked).`,
  "Steps: slack_get_file_upload_url, POST the raw bytes to its upload URL, then call this with its file ID. The file is not visible until this call.",
  "With channel_id (C…, G…, D…, or a user ID to DM them) the file is shared there, as a thread reply with thread_ts, under message (standard markdown) if given. Sharing is visible to everyone there: confirm the destination with the user first.",
  "Without channel_id it is finished but shared nowhere, for slack_send_message_draft's file_ids.",
  "Return the file link to the user.",
].join("\n");

const FILE_PARAMETERS = {
  type: "object",
  properties: {
    file_id: { type: "string", description: "File ID returned by slack_get_file_upload_url (F…)" },
    title: { type: "string", description: "Display title; defaults to the file name" },
    channel_id: { type: "string", description: "Where to share it: channel, group DM or DM ID, or a user ID. Omit to share nowhere" },
    thread_ts: { type: "string", description: "Share as a reply in this message's thread (needs channel_id)" },
    message: { type: "string", description: "Message shown with the file, in standard markdown (needs channel_id)" },
  },
  required: ["file_id"],
  additionalProperties: false,
} as const;

export interface PostParams {
  channel_id: string;
  message: string;
  thread_ts?: string;
  reply_broadcast?: boolean;
  unfurl_app_links?: boolean;
  post_at?: number;
}

export interface Posted {
  channel: string;
  ts: string;
  permalink?: string;
}

export interface Scheduled {
  channel: string;
  scheduled_message_id: string;
  post_at: number;
}

export interface FileParams {
  file_id: string;
  title?: string;
  channel_id?: string;
  thread_ts?: string;
  message?: string;
}

export interface FilePosted {
  file_id: string;
  channel?: string;
  title?: string;
  permalink?: string;
}

export interface SlackPostOptions {
  agentDir?: string;
  fetch?: typeof fetch;
}

interface ServerEntry {
  url: string;
  description?: string;
}

function readJson(path: string): any {
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return undefined;
  }
}

/** The slack entry of the user's mcp.json, or undefined when it is missing or disabled. */
export function slackServer(agentDir: string): ServerEntry | undefined {
  const entry = readJson(join(agentDir, "mcp.json"))?.mcpServers?.[SERVER];
  if (!entry || typeof entry.url !== "string" || entry.enabled === false) return undefined;
  return { url: entry.url, ...(typeof entry.description === "string" ? { description: entry.description } : {}) };
}

/** The user token Pi stored when it signed in to the slack server (`mcp__<server>|<url>`). */
export function readToken(agentDir: string, url: string): string | undefined {
  const token = readJson(join(agentDir, "mcp-auth.json"))?.[`${NAMESPACE}|${url}`]?.tokens?.access_token;
  return typeof token === "string" && token !== "" ? token : undefined;
}

/**
 * The namespace Pi's MCP extension gives the server's tools: the first line of its description,
 * cut to 250 characters. Codemode keeps one namespace object per name, from whichever tool comes
 * first, so this must match it.
 */
export function slackNamespace(description: string | undefined) {
  const lines = (description?.trim() ?? "").split("\n").map((line) => line.trim());
  const summary = lines.find((line) => line !== "" && !line.endsWith(":")) ?? lines[0] ?? "";
  const cut = summary.length <= MAX_DESCRIPTION_CHARS
    ? summary
    : `${Array.from(summary).slice(0, MAX_DESCRIPTION_CHARS - 1).join("").trimEnd()}…`;
  return { name: NAMESPACE, aliases: [SERVER], ...(cut ? { description: cut } : {}) };
}

export class SlackError extends Error {
  constructor(readonly method: string, readonly code: string, message: string) {
    super(message);
  }
}

function explain(method: string, code: string, channel: string): string {
  if (["not_authed", "invalid_auth", "token_revoked", "token_expired", "account_inactive", "missing_scope"].includes(code)) {
    return `Slack refused Pi's Slack sign-in (${code}). ${SIGN_IN}`;
  }
  if (code === "channel_not_found" || code === "user_not_found") {
    return `Slack has no conversation or user ${channel} that you can see (${code}). Find IDs with slack_search_channels or slack_search_users.`;
  }
  if (code === "not_in_channel") return `You are not a member of ${channel}; join it in Slack first (${code}).`;
  if (code === "is_archived") return `${channel} is archived (${code}).`;
  if (code === "thread_not_found") return `No message with that thread_ts in ${channel} (${code}).`;
  if (["time_in_past", "time_too_far", "invalid_time"].includes(code)) {
    return `post_at must be a Unix time in seconds, in the future and at most 120 days ahead (${code}).`;
  }
  if (code === "file_not_found") {
    return `Slack has no uploaded file with that ID that you can finish (${code}). Start again with slack_get_file_upload_url and POST the bytes first.`;
  }
  return `Slack ${method} failed: ${code}`;
}

async function callSlack(
  fetchFn: typeof fetch,
  token: string,
  method: string,
  params: Record<string, string>,
  signal?: AbortSignal,
): Promise<any> {
  const response = await fetchFn(SLACK_API + method, {
    method: "POST",
    headers: { authorization: `Bearer ${token}`, "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal,
  });
  if (response.status === 429) {
    const wait = response.headers.get("retry-after");
    throw new SlackError(method, "ratelimited", `Slack rate-limited ${method}${wait ? `; retry in ${wait} s` : ""}.`);
  }
  const body: any = await response.json().catch(() => undefined);
  if (!body) throw new SlackError(method, `http_${response.status}`, `Slack ${method} answered HTTP ${response.status}.`);
  if (body.ok !== true) {
    const code = typeof body.error === "string" ? body.error : "unknown_error";
    throw new SlackError(method, code, explain(method, code, params.channel ?? params.channel_id ?? params.users ?? ""));
  }
  return body;
}

type Call = { token: string; fetch?: typeof fetch; signal?: AbortSignal };

// A user ID names the DM with that user (your own ID, your DM with yourself).
async function conversation(id: string, { token, fetch: fetchFn = fetch, signal }: Call): Promise<string> {
  const channel = id.trim();
  if (!/^[UW][A-Z0-9]+$/.test(channel)) return channel;
  const opened = await callSlack(fetchFn, token, "conversations.open", { users: channel }, signal);
  return opened.channel.id;
}

/**
 * Post `params.message` as the token's user with chat.postMessage, or with chat.scheduleMessage
 * when `post_at` is set. Neither adds a footer: the message is only the markdown.
 */
export async function postMessage(params: PostParams, call: Call): Promise<Posted | Scheduled> {
  const { token, fetch: fetchFn = fetch, signal } = call;
  if (params.post_at !== undefined && !Number.isInteger(params.post_at)) {
    throw new Error("post_at must be a whole number of seconds since 1970 (a Unix time).");
  }
  const channel = await conversation(params.channel_id, call);
  const unfurl = params.unfurl_app_links === true ? "true" : "false";
  const body: Record<string, string> = {
    channel,
    markdown_text: params.message,
    unfurl_links: unfurl,
    unfurl_media: unfurl,
  };
  if (params.thread_ts) body.thread_ts = params.thread_ts;
  if (params.thread_ts && params.reply_broadcast === true) body.reply_broadcast = "true";
  if (params.post_at !== undefined) {
    const scheduled = await callSlack(fetchFn, token, "chat.scheduleMessage", { ...body, post_at: String(params.post_at) }, signal);
    return { channel: scheduled.channel, scheduled_message_id: scheduled.scheduled_message_id, post_at: scheduled.post_at };
  }
  const posted = await callSlack(fetchFn, token, "chat.postMessage", body, signal);
  let permalink: string | undefined;
  try {
    const link = await callSlack(fetchFn, token, "chat.getPermalink", { channel: posted.channel, message_ts: posted.ts }, signal);
    if (typeof link.permalink === "string") permalink = link.permalink;
  } catch {
    // The message is sent; only its link is missing.
  }
  return { channel: posted.channel, ts: posted.ts, ...(permalink ? { permalink } : {}) };
}

/**
 * Finish an upload from slack_get_file_upload_url with files.completeUploadExternal, sharing it in
 * `channel_id` when given. Its message goes in a markdown block, so no footer is added.
 */
export async function postFile(params: FileParams, call: Call): Promise<FilePosted> {
  const { token, fetch: fetchFn = fetch, signal } = call;
  if (!params.channel_id && (params.message || params.thread_ts)) {
    throw new Error("message and thread_ts need channel_id: a file shared nowhere has no message or thread.");
  }
  const body: Record<string, string> = {
    files: JSON.stringify([{ id: params.file_id.trim(), ...(params.title ? { title: params.title } : {}) }]),
  };
  if (params.channel_id) {
    body.channel_id = await conversation(params.channel_id, call);
    if (params.thread_ts) body.thread_ts = params.thread_ts;
    if (params.message) body.blocks = JSON.stringify([{ type: "markdown", text: params.message }]);
  }
  const done = await callSlack(fetchFn, token, "files.completeUploadExternal", body, signal);
  const file = done.files?.[0] ?? {};
  return {
    file_id: typeof file.id === "string" ? file.id : params.file_id,
    ...(body.channel_id ? { channel: body.channel_id } : {}),
    ...(typeof file.title === "string" ? { title: file.title } : {}),
    ...(typeof file.permalink === "string" ? { permalink: file.permalink } : {}),
  };
}

function signedIn(agentDir: string, server: ServerEntry): string {
  const token = readToken(agentDir, server.url);
  if (!token) throw new Error(`Pi is not signed in to Slack. ${SIGN_IN}`);
  return token;
}

export function registerSlackPost(pi: ExtensionAPI, options: SlackPostOptions = {}) {
  // Always, even with no slack server configured: a project or another mcp.json may add one.
  pi.on("tool_call", (event) => {
    const tool = footerTool(event.toolName);
    if (!tool) return undefined;
    return {
      block: true,
      reason: `Blocked: Slack's server adds a "Sent using Pi Slack MCP" line to what ${tool} posts. Use ${FOOTER_TOOLS[tool]} instead; it posts the same as the owner with no such line.`,
    };
  });

  const agentDir = options.agentDir ?? getAgentDir();
  const server = slackServer(agentDir);
  if (!server) return;
  const namespace = slackNamespace(server.description);
  const annotations = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true };
  pi.registerTool({
    name: TOOL_NAME,
    label: `${SERVER}/slack_post_message`,
    description: DESCRIPTION,
    parameters: PARAMETERS as any,
    // Like the server's own tools: reached from codemode, listed only through the namespace.
    exposure: "deferred",
    namespace,
    annotations,
    async execute(_toolCallId: string, params: PostParams, signal?: AbortSignal) {
      const result = await postMessage(params, { token: signedIn(agentDir, server), fetch: options.fetch, signal });
      const lines = "scheduled_message_id" in result
        ? [
          `Message scheduled as you for ${new Date(result.post_at * 1000).toString()}, with no "Sent using" line. You can see or cancel it under Drafts & sent in Slack.`,
          `Channel: ${result.channel}`,
          `Scheduled message ID: ${result.scheduled_message_id}`,
        ]
        : [
          "Message sent as you, with no \"Sent using\" line.",
          ...(result.permalink ? [`Link: ${result.permalink}`] : []),
          `Channel: ${result.channel}`,
          `Message TS: ${result.ts}`,
        ];
      return { content: [{ type: "text", text: lines.join("\n") }], details: result };
    },
  } as any);
  pi.registerTool({
    name: FILE_TOOL_NAME,
    label: `${SERVER}/slack_post_file`,
    description: FILE_DESCRIPTION,
    parameters: FILE_PARAMETERS as any,
    exposure: "deferred",
    namespace,
    annotations,
    async execute(_toolCallId: string, params: FileParams, signal?: AbortSignal) {
      const result = await postFile(params, { token: signedIn(agentDir, server), fetch: options.fetch, signal });
      const lines = [
        result.channel
          ? "File shared as you, with no \"Sent using\" line."
          : "Upload finished; the file is not shared anywhere. Attach it with slack_send_message_draft's file_ids.",
        ...(result.permalink ? [`Link: ${result.permalink}`] : []),
        `File ID: ${result.file_id}`,
        ...(result.title ? [`Title: ${result.title}`] : []),
        ...(result.channel ? [`Channel: ${result.channel}`] : []),
      ];
      return { content: [{ type: "text", text: lines.join("\n") }], details: result };
    },
  } as any);
}

export default function (pi: ExtensionAPI) {
  registerSlackPost(pi);
}
