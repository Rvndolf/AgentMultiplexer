# AgentMultiplexer — Engineering Roadmap Summary

> Authoritative detailed tracking lives in [`docs/development/roadmap.md`](development/roadmap.md) and [`docs/development/phase-gates.md`](development/phase-gates.md).

## Overview

- **Phase 1 — Desktop Foundation**: `APPROVED` *(Implemented, verified, and branding-migrated to `AgentMultiplexer`)*
- **Phase 2 — Terminal Multiplexer**: `APPROVED` *(Implemented and verified with `node-pty` + `xterm.js`)*
- **Phase 3A — Project Workspace, File Explorer & Git Visibility**: `READY FOR REVIEW` *(Implemented with confined FS access, `highlight.js` viewer, Git diff, debounced watcher, and terminal-project isolation)*
- **Phase 3B — Generic Agent Integration, Account Management, and Adapter Architecture**: `NOT STARTED` *(Provider-independent adapters, account isolation, native conversation discovery/resumption)*
- **Phase 4 — Central Orchestrator Chat, Task Orchestration, and Agent Collaboration**: `NOT STARTED` *(Natural-language multi-agent planning, approval, scoped prompts, sequential/parallel execution, handoffs, checkpoints, recovery)*
- **Phase 5 — Project Management and Workspace Isolation**: `NOT STARTED` *(Multi-repo registration, Git status, optional Git worktrees, workspace mismatch detection)*
- **Phase 6 — Tool and MCP Integration**: `NOT STARTED` *(MCP config, Playwright and other tool servers, explicit permission gating)*
- **Phase 7 — Reliability, Security, and Observability**: `NOT STARTED` *(Crash recovery, checkpoints, log redaction, security audits, concurrent workflow E2E tests)*
- **Phase 8 — Packaging and Release**: `NOT STARTED` *(macOS/Windows/Linux packaging, node-pty unpacking, executable discovery, release docs)*
