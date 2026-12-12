import path from 'node:path';
import { z } from 'zod';
import type { AgentRoleDefinition, ProviderId } from '@shared/types';
import { JsonStorageRepository } from '../persistence/jsonRepository';

export const agentRoleDefinitionSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    name: z.string().trim().min(1).max(80),
    description: z.string().trim().min(1).max(500),
    systemInstructions: z.string().trim().min(1).max(4000),
    readOnly: z.boolean(),
    preferredProviders: z.array(z.string().trim().min(1).max(64)).min(1).max(20),
    isBuiltIn: z.boolean(),
  })
  .strict();

export const agentRoleListSchema = z.array(agentRoleDefinitionSchema).max(100);

export const BUILT_IN_AGENT_ROLES: readonly AgentRoleDefinition[] = [
  {
    id: 'developer',
    name: 'Developer',
    description: 'Implement code changes, refactors, and feature modules within the project workspace.',
    systemInstructions:
      'Implement clean, well-typed changes scoped to the task description. Preserve existing architecture and verify edits.',
    readOnly: false,
    preferredProviders: ['antigravity', 'codex', 'opencode'],
    isBuiltIn: true,
  },
  {
    id: 'researcher',
    name: 'Researcher',
    description: 'Inspect codebase structure, dependencies, constraints, and existing patterns.',
    systemInstructions:
      'Analyze the codebase in read-only mode. Report verified file paths, symbol names, and constraints without modifying files.',
    readOnly: true,
    preferredProviders: ['codex', 'antigravity', 'opencode'],
    isBuiltIn: true,
  },
  {
    id: 'reviewer',
    name: 'Reviewer',
    description: 'Review code changes, security posture, edge cases, and adherence to acceptance criteria.',
    systemInstructions:
      'Perform a thorough read-only review of code and diffs. Highlight bugs, security risks, and missing test coverage.',
    readOnly: true,
    preferredProviders: ['opencode', 'codex', 'antigravity'],
    isBuiltIn: true,
  },
  {
    id: 'tester',
    name: 'Tester',
    description: 'Author automated unit/integration tests and execute test suites to verify behavior.',
    systemInstructions:
      'Write deterministic tests covering acceptance criteria and edge cases. Report exact test commands and outcomes.',
    readOnly: false,
    preferredProviders: ['antigravity', 'codex', 'opencode'],
    isBuiltIn: true,
  },
  {
    id: 'documentation',
    name: 'Documentation Writer',
    description: 'Create and update technical documentation, architecture notes, and usage guides.',
    systemInstructions:
      'Document verified implemented behavior accurately. Keep documentation concise and aligned with codebase reality.',
    readOnly: false,
    preferredProviders: ['opencode', 'antigravity', 'codex'],
    isBuiltIn: true,
  },
  {
    id: 'debugger',
    name: 'Debugger',
    description: 'Diagnose failing builds, runtime errors, or test regressions and implement targeted fixes.',
    systemInstructions:
      'Reproduce the failure, identify root cause from logs and source code, apply a minimal fix, and verify tests pass.',
    readOnly: false,
    preferredProviders: ['antigravity', 'codex', 'opencode'],
    isBuiltIn: true,
  },
];

export interface PlanningRoleSummary {
  id: string;
  name: string;
  description: string;
  readOnly: boolean;
}

/**
 * Manages built-in and optional custom agent roles for deterministic task routing
 * and coordinator planning metadata.
 */
export class RoleRegistry {
  private readonly roles = new Map<string, AgentRoleDefinition>();
  private loaded = false;

  constructor(
    private readonly repository?: JsonStorageRepository<AgentRoleDefinition[]>,
    initialRoles: readonly AgentRoleDefinition[] = BUILT_IN_AGENT_ROLES,
  ) {
    for (const role of initialRoles) {
      this.roles.set(role.id, {
        ...role,
        preferredProviders: [...role.preferredProviders],
      });
    }
  }

  static createFromDirectory(storageDir: string): RoleRegistry {
    const filePath = path.join(storageDir, 'orchestration-roles.json');
    const repo = new JsonStorageRepository<AgentRoleDefinition[]>(
      filePath,
      agentRoleListSchema,
      () =>
        BUILT_IN_AGENT_ROLES.map((role) => ({
          ...role,
          preferredProviders: [...role.preferredProviders],
        })),
    );
    return new RoleRegistry(repo);
  }

  async load(): Promise<AgentRoleDefinition[]> {
    if (this.repository && !this.loaded) {
      const persisted = await this.repository.load();
      this.roles.clear();
      for (const builtIn of BUILT_IN_AGENT_ROLES) {
        this.roles.set(builtIn.id, {
          ...builtIn,
          preferredProviders: [...builtIn.preferredProviders],
        });
      }
      for (const role of persisted) {
        const existing = this.roles.get(role.id);
        this.roles.set(role.id, {
          ...role,
          isBuiltIn: existing ? existing.isBuiltIn : false,
          preferredProviders: [...role.preferredProviders],
        });
      }
      this.loaded = true;
    }
    return this.list();
  }

  list(): AgentRoleDefinition[] {
    return Array.from(this.roles.values()).map((role) => ({
      ...role,
      preferredProviders: [...role.preferredProviders],
    }));
  }

  has(roleId: string): boolean {
    return this.roles.has(roleId);
  }

  get(roleId: string): AgentRoleDefinition | null {
    const role = this.roles.get(roleId);
    return role
      ? { ...role, preferredProviders: [...role.preferredProviders] }
      : null;
  }

  getOrThrow(roleId: string): AgentRoleDefinition {
    const role = this.get(roleId);
    if (!role) {
      throw new Error(`Unknown agent role "${roleId}".`);
    }
    return role;
  }

  async registerCustomRole(
    input: Omit<AgentRoleDefinition, 'isBuiltIn'>,
  ): Promise<AgentRoleDefinition> {
    await this.load();
    if (this.roles.has(input.id)) {
      throw new Error(`Agent role "${input.id}" already exists.`);
    }
    const validated = agentRoleDefinitionSchema.parse({
      ...input,
      isBuiltIn: false,
    });
    this.roles.set(validated.id, validated);
    await this.persist();
    return { ...validated, preferredProviders: [...validated.preferredProviders] };
  }

  async updateRole(
    roleId: string,
    patch: Partial<
      Pick<AgentRoleDefinition, 'name' | 'description' | 'systemInstructions' | 'readOnly' | 'preferredProviders'>
    >,
  ): Promise<AgentRoleDefinition> {
    await this.load();
    const current = this.roles.get(roleId);
    if (!current) {
      throw new Error(`Unknown agent role "${roleId}".`);
    }
    const updated = agentRoleDefinitionSchema.parse({
      ...current,
      ...patch,
      id: current.id,
      isBuiltIn: current.isBuiltIn,
      preferredProviders: patch.preferredProviders ?? current.preferredProviders,
    });
    this.roles.set(roleId, updated);
    await this.persist();
    return { ...updated, preferredProviders: [...updated.preferredProviders] };
  }

  async removeCustomRole(roleId: string): Promise<void> {
    await this.load();
    const current = this.roles.get(roleId);
    if (!current) {
      return;
    }
    if (current.isBuiltIn) {
      throw new Error(`Built-in role "${roleId}" cannot be deleted.`);
    }
    this.roles.delete(roleId);
    await this.persist();
  }

  toPlanningRoleSummaries(): PlanningRoleSummary[] {
    return this.list().map((role) => ({
      id: role.id,
      name: role.name,
      description: role.description,
      readOnly: role.readOnly,
    }));
  }

  setPreferredProviders(roleId: string, preferredProviders: ProviderId[]): Promise<AgentRoleDefinition> {
    return this.updateRole(roleId, { preferredProviders });
  }

  private async persist(): Promise<void> {
    if (!this.repository) {
      return;
    }
    await this.repository.save(this.list());
  }
}
