# Phase 7 — Reliability, Recovery, and Security

**Status**: `NOT STARTED`

---

## 1. Objective
Harden **AgentMultiplexer** across crash recovery, restart reconciliation, transparent quota/unavailability handling, and comprehensive security audits.

## 2. Features to Implement
- **Reliability & Recovery**: Process crash detection, terminal/session/task/context/handoff persistence, startup reconciliation for interrupted workflows, and deterministic `before-quit` cleanup.
- **Account & Quota Handling**: Display provider availability only when exposed by supported interfaces (never fabricate quota data). When an agent becomes unavailable, preserve terminal output, task state, and context handoff, explain the reason, and let the **user** select another authorized account or agent to continue via native resume or a new context-aware session (never auto-rotating accounts to evade quotas).
- **Security**: Full audit of Electron IPC, process spawning, input validation, credential isolation, safe confined file access, MCP permissions, and log/handoff secret redaction.
