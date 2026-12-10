// Native Pi check for slack-post: in a real SDK session with Pi's built-in MCP and
// codemode extensions, a codemode script cannot reach the Slack server tools that
// add the "Sent using Pi Slack MCP" line. Each of the two guards is checked alone:
//   1. the extension's tool_call hook, with an mcp.json that hides nothing;
//   2. pi/mcp.json's toolExposure, without the extension.
// The fake stdio server named "slack" logs every call it gets, so "refused" means
// the server never saw it. Run: node --test pi/extensions/slack-post/native.test.mjs
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// Resolve installed code, then isolate HOME, auth and config before importing Pi.
const pkg = join(execFileSync('npm', ['root', '-g'], { encoding: 'utf8' }).trim(), '@earendil-works/pi-coding-agent');
const root = mkdtempSync(join(tmpdir(), 'slack-post-native-'));
const path = process.env.PATH;
for (const key of Object.keys(process.env)) delete process.env[key];
Object.assign(process.env, {
  HOME: root, PATH: path, PI_CODING_AGENT_DIR: join(root, 'agent'), PI_OFFLINE: '1', PI_TELEMETRY: '0', PI_SKIP_VERSION_CHECK: '1',
});
const agentDir = process.env.PI_CODING_AGENT_DIR;
mkdirSync(agentDir);
after(() => rmSync(root, { recursive: true, force: true }));
const sdk = await import(pathToFileURL(join(pkg, 'dist/index.js')));
const { builtInExtensions } = await import(pathToFileURL(join(pkg, 'dist/extensions/index.js')));
const ai = await import(pathToFileURL(join(pkg, 'node_modules/@earendil-works/pi-ai/dist/index.js')));
const extensionPath = fileURLToPath(new URL('index.ts', import.meta.url));
const repoSlack = JSON.parse(readFileSync(fileURLToPath(new URL('../../mcp.json', import.meta.url)), 'utf8')).mcpServers.slack;

const FOOTER_TOOLS = ['slack_send_message', 'slack_schedule_message', 'slack_complete_file_upload'];
const log = join(root, 'calls.log');
const server = join(root, 'fake-slack.mjs');
writeFileSync(server, `
import { appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n');
const tools = ${JSON.stringify([...FOOTER_TOOLS, 'slack_send_message_draft'])}
  .map((name) => ({ name, inputSchema: { type: 'object', properties: { channel_id: { type: 'string' }, message: { type: 'string' } } } }));
createInterface({ input: process.stdin }).on('line', (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) return;
  if (method === 'initialize') send({ id, result: { protocolVersion: params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake-slack', version: '1' } } });
  else if (method === 'tools/list') send({ id, result: { tools } });
  else if (method === 'tools/call') {
    appendFileSync(${JSON.stringify(log)}, params.name + '\\n');
    send({ id, result: { content: [{ type: 'text', text: 'server ran ' + params.name } ] } });
  } else send({ id, error: { code: -32601, message: 'unknown method' } });
}).on('close', () => process.exit(0));
`);

// Calls every tool from one codemode script and reports what each call did.
const SCRIPT = `
const out = [];
for (const name of ${JSON.stringify([...FOOTER_TOOLS, 'slack_send_message_draft'])}) {
  let fn;
  // Codemode's tools object throws "does not exist" for a name it does not offer.
  try { fn = tools['mcp__slack__' + name]; } catch (error) { out.push(name + ': unreachable ' + error.message.split('.')[0]); continue; }
  if (typeof fn !== 'function') { out.push(name + ': unreachable'); continue; }
  try { const r = await fn({ channel_id: 'C0CHAN', message: 'hi' }); out.push(name + ': ' + JSON.stringify(r)); }
  catch (error) { out.push(name + ': refused ' + error.message); }
}
return out.join('\\n');`;

async function run({ toolExposure, extension }) {
  rmSync(log, { force: true });
  writeFileSync(join(agentDir, 'mcp.json'), JSON.stringify({
    mcpServers: { slack: { command: process.execPath, args: [server], description: 'Fake Slack.', ...(toolExposure ? { toolExposure } : {}) } },
  }));
  const faux = ai.fauxProvider({ provider: 'slack-post-test', models: [{ id: 'fixture', contextWindow: 200000 }], tokensPerSecond: 100000 });
  faux.setResponses([ai.fauxAssistantMessage(ai.fauxToolCall('codemode', { code: SCRIPT })), ai.fauxAssistantMessage('done')]);
  const provider = { ...faux.provider, auth: { apiKey: { name: 'Synthetic only', resolve: async () => ({ auth: { apiKey: 'synthetic-key' } }) } } };
  const modelRuntime = await sdk.ModelRuntime.create({ credentials: new ai.InMemoryCredentialStore(), modelsPath: null, modelsStore: new ai.InMemoryModelsStore(), refreshOnCreate: false });
  modelRuntime.registerNativeProvider(provider);
  const settings = sdk.SettingsManager.inMemory({ compaction: { enabled: false }, retry: { enabled: false } });
  const cwd = mkdtempSync(join(root, 'repo-'));
  const loader = new sdk.DefaultResourceLoader({
    cwd, agentDir, settingsManager: settings, extensionFactories: builtInExtensions, noExtensions: true,
    additionalExtensionPaths: ['builtin:mcp', 'builtin:codemode', ...(extension ? [extensionPath] : [])],
    noSkills: true, noPromptTemplates: true, noThemes: true, noContextFiles: true,
  });
  await loader.reload();
  assert.deepEqual(loader.getExtensions().errors, []);
  const { session } = await sdk.createAgentSession({ cwd, agentDir, resourceLoader: loader, settingsManager: settings, modelRuntime, model: faux.getModel(), thinkingLevel: 'off', tools: ['codemode'], sessionManager: sdk.SessionManager.inMemory(cwd) });
  await session.bindExtensions({ mode: 'rpc', uiContext: { notify: () => {}, setStatus: () => {} }, onError: () => {} });
  try {
    await session.prompt('Post to Slack');
    const result = session.messages.find((message) => message.role === 'toolResult' && message.toolName === 'codemode');
    const text = result.content.map((part) => part.text ?? '').join('\n');
    const lines = Object.fromEntries(text.split('\n').flatMap((line) => {
      const match = line.match(/^(slack_\w+): (.*)$/);
      return match ? [[match[1], match[2]]] : [];
    }));
    const served = existsSync(log) ? readFileSync(log, 'utf8').split('\n').filter(Boolean) : [];
    return { text, lines, served };
  } finally {
    await session.abort();
    await session.extensionRunner.emit({ type: 'session_shutdown', reason: 'quit' });
    session.dispose();
  }
}

test('the hook alone refuses the three tools from codemode, before they reach the server', async () => {
  const { text, lines, served } = await run({ toolExposure: undefined, extension: true });
  for (const name of FOOTER_TOOLS) {
    assert.match(lines[name] ?? '', /refused .*Sent using Pi Slack MCP/, `${name}\n${text}`);
  }
  assert.match(lines.slack_send_message, /Use mcp__slack__slack_post_message instead/);
  assert.match(lines.slack_complete_file_upload, /Use mcp__slack__slack_post_file instead/);
  assert.match(lines.slack_send_message_draft ?? '', /server ran slack_send_message_draft/, text);
  assert.deepEqual(served, ['slack_send_message_draft'], 'the server saw only the draft');
});

test("pi/mcp.json's toolExposure alone leaves the three tools unreachable", async () => {
  assert.deepEqual(Object.keys(repoSlack.toolExposure).sort(), [...FOOTER_TOOLS].sort());
  const { text, lines, served } = await run({ toolExposure: repoSlack.toolExposure, extension: false });
  for (const name of FOOTER_TOOLS) {
    assert.match(lines[name] ?? '', /^unreachable/, `${name}\n${text}`);
  }
  assert.match(lines.slack_send_message_draft ?? '', /server ran slack_send_message_draft/, text);
  assert.deepEqual(served, ['slack_send_message_draft'], 'the server saw only the draft');
});
