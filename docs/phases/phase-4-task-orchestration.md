# Phase 4 — Task Orchestration

**Gate Status**: `NOT STARTED`

---

## 1. Objective
Implement local task management, capability-aware session routing, execution logging, and user-approved failure recovery so interrupted work preserves full context.

## 2. Why This Phase Is Necessary
Developers running multiple agents need structured tracking of what each agent is working on, persisted execution logs, and safe recovery when a process crashes or is interrupted mid-task.

## 3. Features to Implement
- Create, edit, delete, assign, start, pause (where supported), and cancel tasks (`TaskRecord`).
- Full status workflow: `backlog`, `queued`, `assigned`, `running`, `waiting`, `completed`, `failed`, `cancelled`.
- Basic task router that selects an eligible idle/available session matching provider capability and workspace.
- Task history and live execution log viewer (`TaskExecutionLogEntry`).
- Failure/interruption recovery generator (`TaskRecoveryContext`) producing an editable recovery prompt containing original task, completed work, current status, relevant logs, outstanding work, and project/branch info—requiring explicit user approval before resubmitting.

## 4. Technologies Involved
- TypeScript domain services in Main (`src/main/services/task/`)
- Atomic JSON persistence (`JsonStorageRepository<TaskRecord[]>`)
- Zustand task store + React task board/list & recovery review modal

## 5. Technical Concepts to Understand
- Finite state machines and legal task status transitions.
- Capability-based routing (without falsely claiming seamless cross-agent live migration).
- Context preservation and prompt assembly from bounded log tails.
- Human-in-the-loop approval gates before re-executing failed side-effecting tasks.

## 6. Expected Architecture
- `src/main/services/task/taskService.ts`: CRUD, state transitions, JSON persistence.
- `src/main/services/task/taskRouter.ts`: Matches queued tasks to eligible idle sessions.
- `src/main/services/task/recoveryBuilder.ts`: Builds `TaskRecoveryContext` on failure/unexpected exit.
- `src/main/ipc/taskHandlers.ts` + `src/preload/api.ts` (`tasks` namespace).
- `src/renderer/src/features/tasks/`: Task list/detail drawer, assignment controls, and Recovery Approval panel.

## 7. Files Likely to Change / Be Created
- `src/main/services/task/*`, `src/main/ipc/taskHandlers.ts`
- `src/preload/api.ts`
- `src/renderer/src/stores/useTaskStore.ts`, `src/renderer/src/features/tasks/*`, `src/renderer/src/features/dashboard/OverviewView.tsx`

## 8. Implementation Sequence
1. Implement `TaskService` backed by `JsonStorageRepository`.
2. Implement `TaskRouter` and `RecoveryBuilder`.
3. Connect `TaskService` to `AgentSessionManager` lifecycle events so failures capture recovery context automatically.
4. Expose `tasks` IPC handlers and preload methods.
5. Build Tasks UI, history log inspector, and approval-gated recovery prompt editor.

## 9. Testing Requirements
- Unit tests for state transitions, router eligibility rules, and `RecoveryBuilder` output.
- Integration test simulating agent failure mid-task and verifying recovery requires explicit approval before restart.

## 10. Acceptance Criteria
- Tasks can be created, edited, deleted, assigned, started, cancelled, and inspected in history.
- Task router selects eligible configured sessions based on availability and capability.
- Process failures persist `TaskRecoveryContext` and block automatic resubmission until user approval.

## 11. Potential Engineering Challenges
- Keeping task logs bounded so large agent runs don't bloat `tasks.json`.
- Handling race conditions between user cancellation and asynchronous agent exit events.

## 12. Dependencies on Previous Phases
- **Phase 1**: `JsonStorageRepository`, Zod IPC validation, and `Tasks` navigation section.
- **Phase 2 & 3**: Associates tasks with `assignedTerminalId` and `assignedAgentSessionId` and observes agent execution outcomes.
