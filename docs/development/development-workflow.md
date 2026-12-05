# Development Workflow

This document defines the mandatory engineering rules and workflow for building AgentDock phase by phase.

---

## 1. Phase-Gated Delivery Loop

1. **Verify Gate**: Confirm the previous phase is marked `APPROVED` in `docs/development/phase-gates.md`.
2. **Design & Scope Check**: Review the target phase spec in `docs/phases/` and identify dependencies or risks before writing code.
3. **Implement Incrementally**:
   - Define/extend shared contracts in `src/shared/` first.
   - Implement Main process services (`src/main/services/`) and Zod-validated IPC (`src/main/ipc/`).
   - Expose narrow typed methods in `src/preload/api.ts`.
   - Build modular React UI + Zustand state in `src/renderer/src/`.
4. **Verify**:
   - Run `npm run typecheck`.
   - Run `npm test` (and integration/smoke tests).
   - Run `npm start` / `npm run package` to verify real Electron behavior.
5. **Document & Audit**:
   - Update affected `docs/architecture/*`, `docs/phases/*`, `docs/decisions/*`, and `docs/testing/*`.
   - Update `docs/development/phase-gates.md` to `READY FOR REVIEW` and wait for human sign-off.

---

## 2. Code Quality Standards

- **Strict TypeScript**: `strict: true`, `noImplicitAny: true`, `noUncheckedIndexedAccess: true`. Avoid `any`; use `unknown`, generics, or discriminated unions.
- **No Premature Features**: Implement only what belongs to the active phase.
- **No Duplicated Logic**: Share helpers/components rather than duplicating IPC wrappers, validation, or UI cards.
- **Security Hygiene**:
  - Never expose Node.js APIs or raw `ipcRenderer` to the renderer.
  - Never read, store, log, or rotate user OAuth tokens or API keys.
  - Validate every IPC payload in Main before executing OS or filesystem work.
- **Honest Reporting**: Only report tests, builds, or features as passing after executing them on the current codebase and observing all assertions pass.
