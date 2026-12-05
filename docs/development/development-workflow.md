# Development Workflow & Mandatory Engineering Rules

Every phase of **AgentMultiplexer** follows strict phase-gated discipline and honest documentation standards.

---

## 1. Mandatory 26 Engineering Rules

1. Implement one phase at a time.
2. Do not begin the next phase until the current phase passes its acceptance criteria.
3. Inspect the existing repository before implementing changes.
4. Understand the current architecture before introducing abstractions.
5. Do not duplicate existing functionality.
6. Avoid unnecessary dependencies.
7. Prefer simple, maintainable implementations.
8. Do not introduce PostgreSQL or a remote backend for the MVP.
9. Use local persistence initially.
10. Evaluate SQLite only when justified.
11. Keep Electron main-process and renderer responsibilities separate.
12. Use strict TypeScript types.
13. Use runtime validation at IPC boundaries.
14. Add tests for important behavior.
15. Update documentation when architecture changes.
16. Record important architectural decisions in ADRs (`docs/decisions/README.md`).
17. Do not implement future phases prematurely.
18. Never claim completion without verification.
19. Do not assume one provider's capabilities apply to another.
20. Do not bypass provider authentication or authorization.
21. Do not silently rotate accounts.
22. Preserve native provider functionality when possible.
23. Keep all agent integrations behind the adapter boundary.
24. Keep workflow orchestration independent of specific providers.
25. Keep the central Orchestrator Chat separate from provider-native conversations.
26. Preserve existing Phase 1 functionality.

---

## 2. Required Status & Evidence Labeling in Documentation

Every feature in architecture and phase docs must clearly distinguish:
- **Implementation Status**: `Implemented` | `Partially implemented` | `Planned` | `Not started` | `Investigating` | `Verified` | `Unsupported`
- **Provider Capability Evidence**: `Officially documented` | `Experimentally verified` | `Proposed` | `Unknown` | `Unsupported`

Experimentally observed CLI behavior (such as cross-account `/resume` visibility) must never be documented as a guaranteed provider contract without official verification.
