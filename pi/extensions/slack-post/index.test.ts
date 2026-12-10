// bun test ./pi/extensions/slack-post/*.test.ts
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, mock, test } from "bun:test";

mock.module("@earendil-works/pi-coding-agent", () => ({ getAgentDir: () => "/nowhere" }));
const { FILE_TOOL_NAME, FOOTER_TOOLS, NAMESPACE, TOOL_NAME, footerTool, registerSlackPost, slackNamespace } = await import("./index.ts");

const root = mkdtempSync(join(tmpdir(), "slack-post-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

const URL_ = "https://mcp.slack.com/mcp";
const DESCRIPTION = "Slack (the owner's workspace) through Slack's official MCP server.\nSecond line.";
let dirs = 0;

function agentDir({ server = { url: URL_, description: DESCRIPTION } as any, token = "xoxp-test" as string | null } = {}) {
  const dir = join(root, String(dirs++));
  mkdirSync(dir);
  writeFileSync(join(dir, "mcp.json"), JSON.stringify({ mcpServers: server ? { slack: server } : {} }));
  if (token !== null) {
    writeFileSync(join(dir, "mcp-auth.json"), JSON.stringify({
      "mcp__notion|https://mcp.notion.com/mcp": { tokens: { access_token: "other" } },
      [`mcp__slack|${URL_}`]: { tokens: { access_token: token, token_type: "Bearer" } },
    }));
  }
  return dir;
}

interface Call { method: string; auth: string | null; params: Record<string, string> }

// Answers like Slack's Web API; `answers` overrides a method's reply.
function fakeSlack(answers: Record<string, any> = {}) {
  const calls: Call[] = [];
  const fetchFn = (async (url: string, init: RequestInit) => {
    const method = url.replace("https://slack.com/api/", "");
    const params = Object.fromEntries(new URLSearchParams(String(init.body)));
    calls.push({ method, auth: new Headers(init.headers).get("authorization"), params });
    const answer = answers[method] ?? {
      "conversations.open": { ok: true, channel: { id: "D0SELF" } },
      "chat.postMessage": { ok: true, channel: params.channel, ts: "1796860000.000100" },
      "chat.getPermalink": { ok: true, permalink: `https://team.slack.com/archives/${params.channel}/p1796860000000100` },
      "chat.scheduleMessage": { ok: true, channel: params.channel, scheduled_message_id: "Q0SCHED", post_at: Number(params.post_at) },
      "files.completeUploadExternal": {
        ok: true,
        files: [{ id: JSON.parse(params.files ?? "[{}]")[0].id, title: "report.pdf", permalink: "https://team.slack.com/files/U0SELF/F0FILE/report.pdf" }],
      },
    }[method];
    if (answer instanceof Response) return answer;
    return new Response(JSON.stringify(answer ?? { ok: false, error: "unknown_method" }), { status: 200 });
  }) as unknown as typeof fetch;
  return { calls, fetch: fetchFn };
}

function setUp(dir: string, fetchFn?: typeof fetch) {
  const tools: any[] = [];
  const hooks: Record<string, ((event: any) => any)[]> = {};
  registerSlackPost({
    registerTool: (tool: any) => tools.push(tool),
    on: (event: string, handler: any) => (hooks[event] ??= []).push(handler),
  } as any, { agentDir: dir, fetch: fetchFn });
  return { tools, hooks };
}

const register = (dir: string, fetchFn?: typeof fetch) => setUp(dir, fetchFn).tools;

async function send(params: Record<string, unknown>, options: { dir?: string; answers?: Record<string, any>; tool?: string } = {}) {
  const slack = fakeSlack(options.answers);
  const tool = register(options.dir ?? agentDir(), slack.fetch).find((t) => t.name === (options.tool ?? TOOL_NAME));
  const result = await tool.execute("call-1", params, undefined, undefined, {});
  return { result, calls: slack.calls };
}

const share = (params: Record<string, unknown>, options: { answers?: Record<string, any> } = {}) =>
  send(params, { ...options, tool: FILE_TOOL_NAME });

test("joins the slack server's namespace as deferred tools, with the namespace Pi's MCP extension builds", () => {
  const tools = register(agentDir());
  assert.deepEqual(tools.map((tool) => tool.name), ["mcp__slack__slack_post_message", "mcp__slack__slack_post_file"]);
  for (const tool of tools) {
    assert.equal(tool.exposure, "deferred");
    assert.deepEqual(tool.namespace, {
      name: NAMESPACE,
      aliases: ["slack"],
      description: "Slack (the owner's workspace) through Slack's official MCP server.",
    });
  }
  assert.deepEqual(tools[0].parameters.required, ["channel_id", "message"]);
  assert.match(tools[0].description, /slack_send_message_draft/);
  assert.deepEqual(tools[1].parameters.required, ["file_id"]);
  assert.match(tools[1].description, /slack_get_file_upload_url/);
});

test("blocks every Slack server tool that adds the line, in any namespace, and names the replacement", () => {
  const { hooks } = setUp(agentDir());
  assert.equal(hooks.tool_call.length, 1);
  const call = (toolName: string) => hooks.tool_call[0]({ type: "tool_call", toolName, toolCallId: "c1", input: {} });
  for (const [name, replacement] of [
    ["mcp__slack__slack_send_message", TOOL_NAME],
    ["mcp__slack__slack_schedule_message", `${TOOL_NAME} with post_at`],
    ["mcp__slack__slack_complete_file_upload", FILE_TOOL_NAME],
    ["mcp__work_slack__slack_send_message", TOOL_NAME],
    ["mcp__slack__slack_send_message_1a2b3c4d", TOOL_NAME],
  ]) {
    const result = call(name);
    assert.equal(result?.block, true, name);
    assert.ok(result.reason.includes("Sent using Pi Slack MCP"), name);
    assert.ok(result.reason.includes(`Use ${replacement} instead`), name);
  }
  for (const name of [
    TOOL_NAME, FILE_TOOL_NAME, "mcp__slack__slack_send_message_draft", "mcp__slack__slack_get_file_upload_url",
    "mcp__slack__slack_add_reaction", "slack_send_message", "bash",
  ]) {
    assert.equal(call(name), undefined, name);
  }
});

test("blocks them even with no slack server configured", () => {
  const { tools, hooks } = setUp(agentDir({ server: null }));
  assert.equal(tools.length, 0);
  assert.equal(hooks.tool_call[0]({ toolName: "mcp__slack__slack_send_message", input: {} })?.block, true);
});

test("pi/mcp.json hides every tool the hook blocks", () => {
  const config = JSON.parse(readFileSync(join(import.meta.dir, "..", "..", "mcp.json"), "utf8"));
  const hidden = Object.entries(config.mcpServers.slack.toolExposure ?? {}).filter(([, exposure]) => exposure === "hidden").map(([tool]) => tool);
  assert.deepEqual(hidden.sort(), Object.keys(FOOTER_TOOLS).sort());
  for (const tool of hidden) assert.equal(footerTool(`mcp__slack__${tool}`), tool);
});

test("a long description is cut as Pi cuts it", () => {
  const long = "x".repeat(300);
  assert.equal(slackNamespace(long).description, `${"x".repeat(249)}…`);
  assert.equal(slackNamespace("Heading:\nThe summary").description, "The summary");
  assert.equal("description" in slackNamespace(undefined), false);
});

test("registers nothing without an enabled slack server", () => {
  assert.equal(register(agentDir({ server: null })).length, 0);
  assert.equal(register(agentDir({ server: { url: URL_, enabled: false } })).length, 0);
  assert.equal(register(join(root, "missing")).length, 0);
});

test("posts the markdown with chat.postMessage and the stored user token, and returns the link", async () => {
  const { result, calls } = await send({ channel_id: "C0CHAN", message: "**Hi** [link](https://example.com)\n\n| a |\n|---|\n| 1 |" });
  assert.deepEqual(calls.map((call) => call.method), ["chat.postMessage", "chat.getPermalink"]);
  assert.ok(calls.every((call) => call.auth === "Bearer xoxp-test"));
  assert.deepEqual(calls[0].params, {
    channel: "C0CHAN",
    markdown_text: "**Hi** [link](https://example.com)\n\n| a |\n|---|\n| 1 |",
    unfurl_links: "false",
    unfurl_media: "false",
  });
  assert.equal("blocks" in calls[0].params || "text" in calls[0].params, false, "only markdown_text: no footer block");
  assert.deepEqual(calls[1].params, { channel: "C0CHAN", message_ts: "1796860000.000100" });
  assert.deepEqual(result.details, {
    channel: "C0CHAN", ts: "1796860000.000100", permalink: "https://team.slack.com/archives/C0CHAN/p1796860000000100",
  });
  assert.match(result.content[0].text, /^Message sent as you.*\nLink: https:\/\/team\.slack\.com\/archives\/C0CHAN\/p1796860000000100\n/s);
});

test("a user ID is sent to the DM with that user", async () => {
  const { calls, result } = await send({ channel_id: "U0SELF", message: "note to self" });
  assert.deepEqual(calls[0], { method: "conversations.open", auth: "Bearer xoxp-test", params: { users: "U0SELF" } });
  assert.equal(calls[1].params.channel, "D0SELF");
  assert.equal(result.details.channel, "D0SELF");
});

test("thread replies, broadcasts and link previews", async () => {
  const { calls } = await send({ channel_id: "C0CHAN", message: "reply", thread_ts: "1.2", reply_broadcast: true, unfurl_app_links: true });
  assert.deepEqual(calls[0].params, {
    channel: "C0CHAN", markdown_text: "reply", unfurl_links: "true", unfurl_media: "true", thread_ts: "1.2", reply_broadcast: "true",
  });
  const plain = await send({ channel_id: "C0CHAN", message: "no thread", reply_broadcast: true });
  assert.equal("reply_broadcast" in plain.calls[0].params, false, "broadcast only applies to thread replies");
});

test("post_at schedules the markdown with chat.scheduleMessage instead", async () => {
  const { result, calls } = await send({ channel_id: "C0CHAN", message: "**Later**", post_at: 1796900000, thread_ts: "1.2" });
  assert.deepEqual(calls.map((call) => call.method), ["chat.scheduleMessage"]);
  assert.deepEqual(calls[0].params, {
    channel: "C0CHAN", markdown_text: "**Later**", unfurl_links: "false", unfurl_media: "false", thread_ts: "1.2", post_at: "1796900000",
  });
  assert.deepEqual(result.details, { channel: "C0CHAN", scheduled_message_id: "Q0SCHED", post_at: 1796900000 });
  assert.match(result.content[0].text, /^Message scheduled as you for .*no "Sent using" line/);
  await assert.rejects(send({ channel_id: "C0CHAN", message: "x", post_at: 1796900000.5 }), /whole number of seconds/);
  await assert.rejects(
    send({ channel_id: "C0CHAN", message: "x", post_at: 1 }, { answers: { "chat.scheduleMessage": { ok: false, error: "time_in_past" } } }),
    /post_at must be a Unix time in seconds, in the future/,
  );
});

test("slack_post_file shares the upload with files.completeUploadExternal, the message in a markdown block", async () => {
  const { result, calls } = await share({ file_id: "F0FILE", title: "Report", channel_id: "C0CHAN", thread_ts: "1.2", message: "**Here** it is" });
  assert.deepEqual(calls.map((call) => call.method), ["files.completeUploadExternal"]);
  assert.equal(calls[0].auth, "Bearer xoxp-test");
  assert.deepEqual(calls[0].params, {
    files: JSON.stringify([{ id: "F0FILE", title: "Report" }]),
    channel_id: "C0CHAN",
    thread_ts: "1.2",
    blocks: JSON.stringify([{ type: "markdown", text: "**Here** it is" }]),
  });
  assert.deepEqual(result.details, {
    file_id: "F0FILE", channel: "C0CHAN", title: "report.pdf", permalink: "https://team.slack.com/files/U0SELF/F0FILE/report.pdf",
  });
  assert.match(result.content[0].text, /^File shared as you, with no "Sent using" line\.\nLink: https:/);
});

test("slack_post_file to a user ID shares in the DM; without channel_id it shares nowhere", async () => {
  const dm = await share({ file_id: "F0FILE", channel_id: "U0SELF" });
  assert.deepEqual(dm.calls.map((call) => call.method), ["conversations.open", "files.completeUploadExternal"]);
  assert.equal(dm.calls[1].params.channel_id, "D0SELF");
  assert.equal("blocks" in dm.calls[1].params, false);
  const nowhere = await share({ file_id: "F0FILE" });
  assert.deepEqual(nowhere.calls[0].params, { files: JSON.stringify([{ id: "F0FILE" }]) });
  assert.match(nowhere.result.content[0].text, /not shared anywhere.*slack_send_message_draft/);
  for (const extra of [{ message: "hi" }, { thread_ts: "1.2" }]) {
    const slack = fakeSlack();
    const tool = register(agentDir(), slack.fetch).find((t) => t.name === FILE_TOOL_NAME);
    await assert.rejects(tool.execute("c", { file_id: "F0FILE", ...extra }), /need channel_id/);
    assert.equal(slack.calls.length, 0);
  }
  await assert.rejects(
    share({ file_id: "F0NOPE", channel_id: "C0CHAN" }, { answers: { "files.completeUploadExternal": { ok: false, error: "file_not_found" } } }),
    /no uploaded file.*slack_get_file_upload_url/,
  );
});

test("a missing link still reports the message as sent", async () => {
  const { result } = await send({ channel_id: "C0CHAN", message: "hi" }, { answers: { "chat.getPermalink": { ok: false, error: "ratelimited" } } });
  assert.deepEqual(result.details, { channel: "C0CHAN", ts: "1796860000.000100" });
  assert.doesNotMatch(result.content[0].text, /Link:/);
});

test("without a Slack sign-in it says how to sign in and sends nothing", async () => {
  const slack = fakeSlack();
  const [tool, fileTool] = register(agentDir({ token: null }), slack.fetch);
  await assert.rejects(tool.execute("call-1", { channel_id: "C0CHAN", message: "hi" }), /not signed in to Slack.*\/mcp login slack/);
  await assert.rejects(fileTool.execute("call-2", { file_id: "F0FILE", channel_id: "C0CHAN" }), /not signed in to Slack/);
  assert.equal(slack.calls.length, 0);
});

test("Slack's errors come back with what to do", async () => {
  await assert.rejects(
    send({ channel_id: "C0CHAN", message: "hi" }, { answers: { "chat.postMessage": { ok: false, error: "invalid_auth" } } }),
    /refused Pi's Slack sign-in \(invalid_auth\)\. Run `\/mcp login slack`/,
  );
  await assert.rejects(
    send({ channel_id: "C0NOPE", message: "hi" }, { answers: { "chat.postMessage": { ok: false, error: "channel_not_found" } } }),
    /no conversation or user C0NOPE.*slack_search_channels/,
  );
  await assert.rejects(
    send({ channel_id: "C0CHAN", message: "hi" }, { answers: { "chat.postMessage": { ok: false, error: "msg_too_long" } } }),
    /Slack chat\.postMessage failed: msg_too_long/,
  );
  await assert.rejects(
    send({ channel_id: "C0CHAN", message: "hi" }, {
      answers: { "chat.postMessage": new Response("", { status: 429, headers: { "retry-after": "30" } }) },
    }),
    /rate-limited chat\.postMessage; retry in 30 s/,
  );
});
