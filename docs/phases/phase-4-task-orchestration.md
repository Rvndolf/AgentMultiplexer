# Phase 4 — Central Orchestrator Chat, Task Orchestration, and Agent Collaboration

**Status**: `NOT STARTED`

---

## 1. Objective
Deliver **AgentMultiplexer's** primary user experience: the **Central Orchestrator Chat** and **Workflow View**, enabling users to describe multi-agent tasks in natural language, review and edit generated execution plans, dispatch scoped instructions across independent agents (sequentially, in parallel, or mixed DAGs), transfer explicit artifact handoffs, and recover safely via checkpoints and native resumption vs. structured handoffs.

## 2. Why This Phase Is Necessary
Managing separate terminals and CLIs manually defeats the purpose of a workspace orchestrator. Building Phase 4 atop Phase 3 adapters ensures the Central Chat acts as a real coordinator over independent workers rather than a disconnected chatbot or merged provider prompt.

## 3. Features to Implement
- **Workflow & Task Data Models**: Workflows, tasks (`backlog`, `queued`, `assigned`, `running`, `waiting`, `completed`, `failed`, `cancelled`), dependency graphs, checkpoints, artifact/handoff packages, and approval records.
- **Orchestrator Service**: Natural-language request parsing, project/agent/skill resolution, ambiguity detection, deterministic MVP workflow planning, and result synthesis.
- **Central Orchestrator Chat (Primary UI Surface)**: Natural-language prompt input, plan preview/approval cards, progress updates, clarification prompts, sensitive-action approvals, final synthesized report, and follow-up Q&A.
- **Plan Preview & Editing**: Approve, reject, edit task prompts, reassign agents/accounts, reorder steps, add/remove tasks, toggle parallel vs. sequential execution.
- **Scoped Instruction & Skill Resolution**: Generate tailored instructions + upstream artifacts per agent; invoke native skills only when adapter-supported, otherwise apply labeled AgentMultiplexer task templates.
- **Sequential, Parallel & Mixed Execution**: Coordinate `Research -> Implement -> Review` chains, concurrent independent tasks, and multi-branch synthesis.
- **Workflow View**: Structured list/timeline showing workflow status, tasks, dependencies, parallel lanes, handoffs, waiting/failed states, and approvals.
- **Checkpointing & Dual Recovery**: Persist secret-free `WorkflowCheckpoint` snapshots; offer **Native Conversation Resumption** (where supported) or **Structured Agent Handoff** (explicitly user-approved, never silently rotating accounts).

## 4. Technologies Involved
- Main-process Orchestrator & Workflow Engine (`src/main/services/orchestrator/`, `src/main/services/task/`)
- Phase 3 `AgentAdapter` registry, `AccountManager`, `ConversationManager`
- `JsonStorageRepository` (evaluating SQLite if workflow/artifact query needs justify it)
- React + Zustand UI for Central Chat and Workflow View

## 5. Technical Concepts to Understand
- DAG (Directed Acyclic Graph) dependency scheduling for sequential and parallel tasks.
- Scoped context engineering vs. naive prompt broadcasting.
- Provenance-preserving artifact handoffs vs. hidden model state.
- Human-in-the-loop approval gates and deterministic failure recovery.

## 6. Expected Architecture
See [Central Orchestrator Chat & Workflow Architecture](../architecture/orchestrator-architecture.md).

## 7. Files Likely to Change / Be Created
- `src/shared/types/task.ts`, `src/shared/types/orchestrator.ts`, `src/shared/types/ipc.ts`, `src/shared/constants/ipc.ts`
- `src/main/services/orchestrator/` (`planner.ts`, `orchestratorService.ts`, `instructionBuilder.ts`, `skillResolver.ts`)
- `src/main/services/task/` (`workflowService.ts`, `artifactManager.ts`, `checkpointService.ts`, `recoveryService.ts`)
- `src/main/ipc/orchestratorHandlers.ts`, `taskHandlers.ts`, `src/preload/api.ts`
- `src/renderer/src/stores/useOrchestratorStore.ts`, `useWorkflowStore.ts`
- `src/renderer/src/features/chat/`, `src/renderer/src/features/workflows/`, `src/renderer/src/components/Sidebar.tsx`

## 8. Implementation Sequence (11 Steps)
1. Implement workflow, task, checkpoint, artifact, and approval data models.
2. Implement deterministic orchestration/planning service.
3. Build the Central Orchestrator Chat UI surface.
4. Implement plan generation (dependency & parallelism detection).
5. Implement editable plan preview and user approval flow.
6. Implement agent/account assignment and scoped prompt generation.
7. Implement sequential workflow execution (`Research -> Implementation -> Review`).
8. Implement parallel workflow execution (coordinating with workspace isolation when modifying files).
9. Implement artifact storage and provenance-tracked handoffs.
10. Implement live workflow progress, Workflow View, and final chat synthesis.
11. Implement pause, resume, cancellation (verified against actual process state), checkpointing, native resumption, and user-approved structured handoff recovery.

## 9. Testing Requirements
- Sequential workflow tests (`Research -> Implement -> Review`), parallel execution tests (`A || B -> Synthesis`), and mixed DAG tests using deterministic adapter doubles.
- Failure/checkpoint recovery tests verifying user approval gates, zero credential leakage, and no automatic account rotation.

## 10. Acceptance Criteria
1. User can enter a multi-agent natural-language request in Orchestrator Chat, inspect/edit the generated plan, and approve execution.
2. Agents receive separate scoped instructions and retain independent processes and native conversations.
3. Sequential, parallel, and mixed workflows execute accurately and pass structured artifacts between dependent tasks.
4. Central Chat synthesizes final results while Workflow View displays live task/dependency/handoff state.
5. Interrupted or quota-limited tasks persist checkpoints and support explicit user-approved recovery (native resume or structured handoff).

## 11. Potential Engineering Challenges
- Preventing concurrent file-editing tasks from colliding before/without Git worktree isolation.
- Handling ambiguous user requests gracefully without over-prompting for trivial single-agent actions.
- Keeping cancellation honest (waiting for confirmed OS process termination before marking `cancelled`).

## 12. Dependencies on Previous Phases
- **Phases 1–3**: Built directly atop hardened IPC/persistence, `TerminalManager`, `AgentAdapter` registry, `AccountProfile`, and `ConversationManager`.
