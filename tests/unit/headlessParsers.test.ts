import { beforeEach, describe, expect, it, vi } from 'vitest';
import * as executableResolver from '@main/platform/executableResolver';
import { AntigravityAdapter } from '@main/services/agent/antigravityAdapter';
import { CodexAdapter } from '@main/services/agent/codexAdapter';
import { OpenCodeAdapter } from '@main/services/agent/opencodeAdapter';
import { UnsupportedHeadlessExecutionError } from '@main/services/agent/providerAdapter';
import {
  AntigravityHeadlessParser,
  CodexHeadlessParser,
  createHeadlessParser,
  OpenCodeHeadlessParser,
} from '@main/services/orchestration/headlessParsers';

const META = {
  runId: 'run-1',
  workflowId: 'wf-1',
  taskId: 'task-1',
};

describe('Headless Stream Parsers & Provider Headless Specs', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it('parses real Stage A Antigravity NDJSON fixture, non-SUCCESS status, tool steps, and secret redaction', () => {
    const parser = new AntigravityHeadlessParser({ ...META, providerId: 'antigravity' });
    const stageALines = [
      '{"event":"init","conversation_id":"0be1c952-5507-4b64-a398-c2551ded340f","init":{"cwd":"/repo","tools":["view_file"],"permission_mode":"request-review","expanded_commands":[{"name":"plan","type":"system"}]}}',
      '{"event":"step_update","step_update":{"conversation_id":"0be1c952-5507-4b64-a398-c2551ded340f","step_index":0,"state":"DONE","step_type":"user_input"}}',
      '{"event":"step_update","step_update":{"conversation_id":"0be1c952-5507-4b64-a398-c2551ded340f","step_index":1,"state":"ACTIVE","step_type":"agent_response","text_delta":"READY"}}',
      '{"event":"step_update","step_update":{"conversation_id":"0be1c952-5507-4b64-a398-c2551ded340f","step_index":1,"state":"DONE","step_type":"agent_response","text_delta":"\\n","duration_seconds":3.01,"usage":{"input_tokens":12446,"output_tokens":122,"thinking_tokens":120,"cache_read_tokens":0,"total_tokens":12568}}}',
      '{"event":"result","result":{"conversation_id":"0be1c952-5507-4b64-a398-c2551ded340f","status":"SUCCESS","response":"READY\\n","duration_seconds":3.05,"num_turns":1,"usage":{"input_tokens":12446,"output_tokens":122,"thinking_tokens":120,"cache_read_tokens":0,"total_tokens":12568}}}',
    ];

    const emitted = stageALines.flatMap((line) => parser.parseStdoutLine(line));
    expect(emitted.some((e) => e.type === 'session_started' && e.nativeSessionId === '0be1c952-5507-4b64-a398-c2551ded340f')).toBe(true);
    expect(emitted.some((e) => e.type === 'text_delta' && e.text === 'READY')).toBe(true);
    expect(emitted.some((e) => e.type === 'usage' && e.usage.totalTokens === 12568)).toBe(true);

    const state = parser.getFinalState();
    expect(state.nativeSessionId).toBe('0be1c952-5507-4b64-a398-c2551ded340f');
    expect(state.finalText).toBe('READY');
    expect(state.fatalError).toBeNull();
    expect(state.resultStatus).toBe('SUCCESS');

    // Non-SUCCESS result status even when process exits 0 must record fatalError
    const errParser = new AntigravityHeadlessParser({ ...META, providerId: 'antigravity' });
    errParser.parseStdoutLine('{"event":"init","conversation_id":"c-err"}');
    const warnEvents = [
      ...errParser.parseStdoutLine('not-valid-json sk-ant-secretvalue123456'),
      ...errParser.parseStderrLine('stderr token Bearer abcdefghijklmnop'),
    ];
    expect(warnEvents).toHaveLength(2);
    expect(warnEvents[0]?.type === 'warning' && warnEvents[0].message).not.toContain('sk-ant-secretvalue123456');
    expect(warnEvents[1]?.type === 'warning' && warnEvents[1].message).not.toContain('abcdefghijklmnop');

    errParser.parseStdoutLine(
      '{"event":"step_update","step_update":{"step_type":"tool_call","tool_name":"view_file","file_path":"src/index.ts","state":"DONE"}}',
    );
    errParser.parseStdoutLine(
      '{"event":"result","result":{"status":"FAILED","error":"Permission denied"}}',
    );
    const errState = errParser.getFinalState();
    expect(errState.fatalError).toBe('Permission denied');
    expect(errState.filesModified).toEqual(['src/index.ts']);
  });

  it('parses real Stage A Codex JSONL fixture, separates non-fatal config warnings from turn.failed, and captures tool activity', () => {
    const parser = new CodexHeadlessParser({ ...META, providerId: 'codex' });
    const stageALines = [
      '{"type":"thread.started","thread_id":"01a25cf4-da84-7e41-8967-0d99f458a19d"}',
      '{"type":"item.completed","item":{"id":"item_0","type":"error","message":"Codex is ignoring 1 unrecognized configuration setting."}}',
      '{"type":"turn.started"}',
      '{"type":"item.completed","item":{"id":"item_2","type":"agent_message","text":"READY"}}',
      '{"type":"turn.completed","usage":{"input_tokens":16823,"cached_input_tokens":10624,"cache_write_input_tokens":0,"output_tokens":5,"reasoning_output_tokens":0}}',
    ];

    const events = stageALines.flatMap((line) => parser.parseStdoutLine(line));
    expect(events.some((e) => e.type === 'session_started' && e.nativeSessionId === '01a25cf4-da84-7e41-8967-0d99f458a19d')).toBe(true);
    expect(events.some((e) => e.type === 'warning' && e.message.includes('unrecognized configuration'))).toBe(true);
    expect(events.some((e) => e.type === 'text_delta' && e.text === 'READY')).toBe(true);
    expect(events.some((e) => e.type === 'usage' && e.usage.inputTokens === 16823 && e.usage.cachedReadTokens === 10624)).toBe(true);

    const state = parser.getFinalState();
    expect(state.fatalError).toBeNull();
    expect(state.finalText).toBe('READY');

    // Tool activity + fatal turn.failed
    const failParser = new CodexHeadlessParser({ ...META, providerId: 'codex' });
    const toolEvents = [
      ...failParser.parseStdoutLine('{"type":"item.started","item":{"type":"command_execution","command":"npm test"}}'),
      ...failParser.parseStdoutLine('{"type":"item.completed","item":{"type":"file_change","path":"src/app.ts"}}'),
    ];
    expect(toolEvents.filter((e) => e.type === 'tool_activity')).toHaveLength(2);
    failParser.parseStdoutLine('{"type":"turn.failed","error":{"message":"Sandbox denied"}}');
    const failState = failParser.getFinalState();
    expect(failState.commandsExecuted).toEqual(['npm test']);
    expect(failState.filesModified).toEqual(['src/app.ts']);
    expect(failState.fatalError).toBe('Sandbox denied');
  });

  it('parses real Stage A OpenCode JSONL fixture, tool_use, cost/usage, and errors', () => {
    const parser = new OpenCodeHeadlessParser({ ...META, providerId: 'opencode' });
    const stageALines = [
      '{"type":"step_start","timestamp":1796855898199,"sessionID":"ses_da30ae7f8ffePcr0m2dSAg3Hgl","part":{"type":"step-start"}}',
      '{"type":"text","timestamp":1796855898211,"sessionID":"ses_da30ae7f8ffePcr0m2dSAg3Hgl","part":{"type":"text","text":"READY"}}',
      '{"type":"step_finish","timestamp":1796855898232,"sessionID":"ses_da30ae7f8ffePcr0m2dSAg3Hgl","part":{"type":"step-finish","reason":"stop","cost":0,"tokens":{"input":5292,"output":4,"reasoning":0,"cache":{"read":768,"write":0}}}}',
    ];

    const events = stageALines.flatMap((line) => parser.parseStdoutLine(line));
    expect(events.filter((e) => e.type === 'session_started')).toHaveLength(1);
    expect(events.some((e) => e.type === 'text_delta' && e.text === 'READY')).toBe(true);
    expect(events.some((e) => e.type === 'usage' && e.usage.inputTokens === 5292 && e.usage.costUsd === 0)).toBe(true);

    const state = parser.getFinalState();
    expect(state.nativeSessionId).toBe('ses_da30ae7f8ffePcr0m2dSAg3Hgl');
    expect(state.finalText).toBe('READY');
    expect(state.fatalError).toBeNull();

    // Tool use + step_finish error
    const toolParser = new OpenCodeHeadlessParser({ ...META, providerId: 'opencode' });
    toolParser.parseStdoutLine(
      '{"type":"tool_use","sessionID":"ses_1","part":{"tool":"bash","state":{"status":"completed","input":{"command":"git status","filePath":"README.md"}}}}',
    );
    toolParser.parseStdoutLine(
      '{"type":"step_finish","sessionID":"ses_1","part":{"reason":"error","error":"Model quota exceeded"}}',
    );
    const toolState = toolParser.getFinalState();
    expect(toolState.commandsExecuted).toEqual(['git status']);
    expect(toolState.filesModified).toEqual(['README.md']);
    expect(toolState.fatalError).toBe('Model quota exceeded');

    expect(() => createHeadlessParser('unknown-provider', { ...META, providerId: 'unknown-provider' })).toThrow(
      UnsupportedHeadlessExecutionError,
    );
  });

  it('builds safe provider headless specs and forbids dangerous bypass flags', async () => {
    vi.spyOn(executableResolver, 'resolveExecutable').mockImplementation(async (cmd) => `/opt/homebrew/bin/${cmd}`);
    vi.spyOn(executableResolver, 'runCliProbe').mockResolvedValue({
      ok: true,
      exitCode: 0,
      stdout: '1.0.0',
      stderr: '',
    });

    const agy = new AntigravityAdapter();
    expect(agy.getCapabilities().headlessExecution).toMatchObject({
      readOnly: true,
      write: false,
      accountIsolation: 'cli-default-only',
    });

    const agyRead = await agy.buildHeadlessSpec({
      workingDirectory: '/repo',
      prompt: '/leading-slash task',
      writeAccessRequired: false,
      writeAccessApproved: false,
      timeoutMs: 45_000,
      account: null,
      accountEnvOverrides: {},
    });
    expect(agyRead.args).toContain('--mode');
    expect(agyRead.args).toContain('plan');
    expect(agyRead.args).toContain('--sandbox');
    expect(agyRead.args).not.toContain('--disable-slash-commands');
    expect(agyRead.args).not.toContain('--dangerously-skip-permissions');
    expect(agyRead.args[agyRead.args.length - 1]).toMatch(/^Task Context:\n/);

    await expect(
      agy.buildHeadlessSpec({
        workingDirectory: '/repo',
        prompt: 'Edit file',
        writeAccessRequired: true,
        writeAccessApproved: true,
        account: null,
        accountEnvOverrides: {},
      }),
    ).rejects.toThrow(UnsupportedHeadlessExecutionError);

    const codex = new CodexAdapter();
    const codexRead = await codex.buildHeadlessSpec({
      workingDirectory: '/repo',
      prompt: 'Inspect repo',
      writeAccessRequired: false,
      writeAccessApproved: false,
      skipGitRepoCheck: true,
      account: null,
      accountEnvOverrides: {},
    });
    expect(codexRead.args).toEqual([
      'exec',
      '--json',
      '--color',
      'never',
      '-C',
      '/repo',
      '--sandbox',
      'read-only',
      '--skip-git-repo-check',
      '-',
    ]);
    expect(codexRead.stdinInput).toBe('Inspect repo');

    const codexWrite = await codex.buildHeadlessSpec({
      workingDirectory: '/repo',
      prompt: 'Fix bug',
      writeAccessRequired: true,
      writeAccessApproved: true,
      account: null,
      accountEnvOverrides: {},
    });
    expect(codexWrite.args).toContain('workspace-write');
    expect(codexWrite.args).toContain('--approve-for-me');
    expect(codexWrite.args).not.toContain('danger-full-access');
    expect(codexWrite.args).not.toContain('--dangerously-bypass-approvals-and-sandbox');

    const opencode = new OpenCodeAdapter();
    const ocNoAuto = await opencode.buildHeadlessSpec({
      workingDirectory: '/repo',
      prompt: 'Write docs',
      writeAccessRequired: true,
      writeAccessApproved: true,
      allowOpenCodeAutoApprove: false,
      account: null,
      accountEnvOverrides: { XDG_DATA_HOME: '/tmp/oc/data' },
    });
    expect(ocNoAuto.args).not.toContain('--auto');
    expect(ocNoAuto.envOverrides).toEqual({ XDG_DATA_HOME: '/tmp/oc/data' });

    const ocWithAuto = await opencode.buildHeadlessSpec({
      workingDirectory: '/repo',
      prompt: 'Write docs',
      writeAccessRequired: true,
      writeAccessApproved: true,
      allowOpenCodeAutoApprove: true,
      account: null,
      accountEnvOverrides: {},
    });
    expect(ocWithAuto.args).toContain('--auto');
  });
});
