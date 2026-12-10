import fs from 'node:fs/promises';
import path from 'node:path';
import type {
  AcceptanceCriterion,
  AgentReport,
  CoordinatorProviderId,
  CriterionEvaluationStatus,
  EvaluationOutcomeClass,
  TaskEvaluationCriterionResult,
  TaskEvaluationRecord,
} from '@shared/types';
import { isPathInsideRoot } from '../../platform/pathHelper';
import type { CoordinatorAgentService } from '../coordinator/coordinatorAgentService';
import { AppLogger, scrubSensitiveStrings } from '../logging/logger';
import { taskEvaluationRecordSchema } from './orchestrationSchemas';
import type {
  TaskDispatchContext,
  TaskDispatchOutcome,
  TaskOutcomeEvaluation,
  TaskOutcomeEvaluator,
} from './orchestratorService';

const TEST_CLAIM_REGEX =
  /\b(tests?\s+(?:pass|passed|passing)|unit\s+tests?\s+(?:pass|passed)|typecheck\s+(?:pass|passed))\b/i;
const VERIFICATION_CMD_REGEX =
  /\b(vitest|jest|mocha|pytest|ava|tap|cargo\s+test|go\s+test|npm\s+(?:run\s+)?(?:test|typecheck|lint|check)|pnpm\s+(?:run\s+)?(?:test|typecheck|lint|check)|yarn\s+(?:test|typecheck|lint|check)|tsc\b|eslint\b|biome\b|ruff\b|mypy\b|flake8\b)\b/i;
const ERROR_ISSUE_REGEX = /\b(fail|failed|error|exception|broken|crash|blocked|timeout)\b/i;

export interface ResultEvaluatorDependencies {
  coordinatorAgentService?: Pick<CoordinatorAgentService, 'evaluateTaskReport'>;
  useCoordinatorForSemanticCriteria?: boolean;
  checkFileExists?: (absPath: string) => Promise<boolean>;
  platform?: NodeJS.Platform;
}

async function defaultCheckFileExists(absPath: string): Promise<boolean> {
  try {
    await fs.stat(absPath);
    return true;
  } catch {
    return false;
  }
}

function normalizePosixRelPath(raw: string): string {
  return raw.replace(/\\/g, '/').replace(/^\.\//, '').replace(/\/+$/, '').toLowerCase();
}

/**
 * Evidence-based task outcome evaluator combining deterministic verification
 * of execution integrity and structured acceptance criteria with optional,
 * bounded CoordinatorProvider semantic evaluation.
 */
export class ResultEvaluator implements TaskOutcomeEvaluator {
  private readonly logger = new AppLogger('orchestration:evaluator');
  private readonly useCoordinator: boolean;
  private readonly checkFileExists: (absPath: string) => Promise<boolean>;
  private readonly platform: NodeJS.Platform;

  constructor(private readonly deps: ResultEvaluatorDependencies = {}) {
    this.useCoordinator =
      deps.useCoordinatorForSemanticCriteria ?? Boolean(deps.coordinatorAgentService);
    this.checkFileExists = deps.checkFileExists ?? defaultCheckFileExists;
    this.platform = deps.platform ?? process.platform;
  }

  async evaluate(
    context: TaskDispatchContext,
    outcome: TaskDispatchOutcome,
  ): Promise<TaskOutcomeEvaluation> {
    const attemptNumber =
      (context.task.retryCount ?? 0) + (context.task.revisionCount ?? 0) + 1;
    const report = outcome.report ?? null;

    // 1. Deterministic execution integrity gate (LLM coordinator cannot override).
    if (outcome.status === 'cancelled' || context.signal.aborted) {
      const reason = scrubSensitiveStrings(
        outcome.error || 'Task was cancelled before completion.',
      );
      return this.buildResult({
        taskId: context.task.id,
        verdict: 'cancelled',
        evalVerdict: 'failed',
        outcomeClass: 'rejected',
        attemptNumber,
        summary: reason,
        criteriaResults: [],
        missingEvidence: [reason],
        revisionFeedback: null,
        evaluatedBy: 'deterministic',
      });
    }

    if (outcome.status === 'blocked' || report?.completionStatus === 'blocked') {
      const reason = scrubSensitiveStrings(
        outcome.error || report?.summary || 'Task reported blocked.',
      );
      return this.buildResult({
        taskId: context.task.id,
        verdict: 'blocked',
        evalVerdict: 'blocked',
        outcomeClass: 'rejected',
        attemptNumber,
        summary: reason,
        criteriaResults: [],
        missingEvidence: [reason],
        revisionFeedback: null,
        evaluatedBy: 'deterministic',
      });
    }

    if (
      outcome.status === 'failed' ||
      !report ||
      (report.exitCode !== null && report.exitCode !== 0) ||
      report.completionStatus === 'failed'
    ) {
      const reason = scrubSensitiveStrings(
        outcome.error ||
          report?.unresolvedIssues[0] ||
          report?.summary ||
          `Task execution failed (exitCode=${report?.exitCode ?? 'null'}).`,
      );
      return this.buildResult({
        taskId: context.task.id,
        verdict: 'failed',
        evalVerdict: 'failed',
        outcomeClass: 'rejected',
        attemptNumber,
        summary: reason,
        criteriaResults: [],
        missingEvidence: [reason],
        revisionFeedback: null,
        evaluatedBy: 'deterministic',
      });
    }

    const missingEvidence: string[] = [];
    const criteriaResults: TaskEvaluationCriterionResult[] = [];

    if (report.completionStatus === 'partial') {
      missingEvidence.push('Agent reported partial completion rather than full completion.');
    }

    const isSubstanceless =
      report.summary.trim() === '' &&
      report.rawOutputExcerpt.trim() === '' &&
      report.filesModified.length === 0 &&
      report.commandsExecuted.length === 0 &&
      report.testResults.length === 0;
    if (isSubstanceless) {
      missingEvidence.push(
        'Process exited 0 without summary, output excerpt, file changes, commands, or test results.',
      );
    }

    const failedTests = report.testResults.filter((t) => !t.passed);
    if (failedTests.length > 0) {
      for (const test of failedTests) {
        missingEvidence.push(
          `Verification check "${test.name}" failed: ${test.summary || `exitCode=${test.exitCode ?? 'unknown'}`}`,
        );
      }
    }

    // Detect unresolved error-like issues contradicting reported_complete
    const blockingIssues = report.unresolvedIssues.filter((issue) =>
      ERROR_ISSUE_REGEX.test(issue),
    );
    if (blockingIssues.length > 0) {
      missingEvidence.push(
        `Agent report contains unresolved failure indicators: ${blockingIssues.slice(0, 3).join('; ')}`,
      );
    }

    // 2. Deterministic structured criteria evaluation
    const structured = context.task.structuredCriteria ?? [];
    let hasUnverifiedRequiredCustom = false;
    const semanticCustomCriteria: AcceptanceCriterion[] = [];

    for (const criterion of structured) {
      if (criterion.kind === 'custom') {
        semanticCustomCriteria.push(criterion);
        continue;
      }
      const result = await this.evaluateStructuredCriterion(criterion, context, report);
      criteriaResults.push(result);
      if (!result.met && criterion.required) {
        missingEvidence.push(`[${criterion.kind}] ${criterion.description}: ${result.evidence}`);
      }
    }

    // 3. Always run deterministic plain-string checks when no required structured criteria replace them
    const hasRequiredStructured = structured.some((c) => c.required);
    if (!hasRequiredStructured) {
      for (const textCriterion of context.task.acceptanceCriteria) {
        const check = this.evaluatePlainStringCriterion(textCriterion, report);
        criteriaResults.push(check);
        if (!check.met) {
          missingEvidence.push(`${textCriterion}: ${check.evidence}`);
        }
      }
    }

    const workflowHasCoordinator = context.workflow.coordinatorProviderId !== null;
    const willUseCoordinator =
      this.useCoordinator &&
      workflowHasCoordinator &&
      Boolean(this.deps.coordinatorAgentService) &&
      missingEvidence.length === 0 &&
      (semanticCustomCriteria.length > 0 ||
        (!hasRequiredStructured && context.task.acceptanceCriteria.length > 0));

    let outcomeClass: EvaluationOutcomeClass = 'accepted';
    let evaluatedBy: CoordinatorProviderId | 'deterministic' = 'deterministic';

    if (!willUseCoordinator) {
      for (const criterion of semanticCustomCriteria) {
        if (criterion.required) {
          hasUnverifiedRequiredCustom = true;
          missingEvidence.push(
            `[custom] ${criterion.description}: No semantic coordinator available to verify custom criterion.`,
          );
        }
        criteriaResults.push({
          criterionId: criterion.id,
          criterion: criterion.description,
          met: false,
          status: 'inconclusive',
          evidence: 'No semantic coordinator available to verify custom criterion.',
        });
      }
    }

    // If deterministic gate already found missing/failed evidence, return revision_required now
    if (missingEvidence.length > 0) {
      if (failedTests.length > 0) {
        outcomeClass = 'rejected';
      } else if (
        hasUnverifiedRequiredCustom ||
        criteriaResults.some((c) => c.status === 'inconclusive')
      ) {
        outcomeClass = 'inconclusive';
      } else {
        outcomeClass = 'incomplete';
      }

      const feedback = this.buildRevisionFeedback(missingEvidence, criteriaResults);
      const summary = scrubSensitiveStrings(
        `Deterministic evaluation rejected completion: ${missingEvidence[0]}`,
      ).slice(0, 3900);

      return this.buildResult({
        taskId: context.task.id,
        verdict: 'revision_required',
        evalVerdict: 'revision_required',
        outcomeClass,
        attemptNumber,
        summary,
        criteriaResults,
        missingEvidence,
        revisionFeedback: feedback,
        evaluatedBy: 'deterministic',
      });
    }

    // 4. Optional bounded Coordinator semantic evaluation
    if (willUseCoordinator && this.deps.coordinatorAgentService) {
      try {
        const coordEval = await this.deps.coordinatorAgentService.evaluateTaskReport({
          objective: context.workflow.objective,
          task: context.task,
          report,
          ...(context.workflow.coordinatorProviderId
            ? { coordinatorProviderId: context.workflow.coordinatorProviderId }
            : {}),
          ...(context.workflow.coordinatorModelId
            ? { modelId: context.workflow.coordinatorModelId }
            : {}),
        });
        evaluatedBy = coordEval.evaluatedBy as CoordinatorProviderId;

        const mergedCriteria = [...criteriaResults];
        for (const coordItem of coordEval.criteriaResults) {
          const idx = mergedCriteria.findIndex(
            (existing) =>
              existing.criterion.toLowerCase() === coordItem.criterion.toLowerCase(),
          );
          if (idx < 0) {
            mergedCriteria.push({
              ...coordItem,
              status: coordItem.met ? 'met' : 'not_met',
            });
          } else if (!coordItem.met && mergedCriteria[idx]!.met) {
            // Coordinator can downgrade a plain-string criterion, never override deterministic failure
            mergedCriteria[idx] = {
              ...mergedCriteria[idx]!,
              met: false,
              status: 'not_met',
              evidence: coordItem.evidence,
            };
          }
        }

        const optionalStructuredIds = new Set(
          structured.filter((c) => !c.required).map((c) => c.id),
        );
        const optionalStructuredDescriptions = new Set(
          structured.filter((c) => !c.required).map((c) => c.description.toLowerCase()),
        );
        const isOptionalCriterion = (c: TaskEvaluationCriterionResult): boolean =>
          (c.criterionId != null && optionalStructuredIds.has(c.criterionId)) ||
          optionalStructuredDescriptions.has(c.criterion.toLowerCase());

        // M4.1-03: Every required custom criterion must be explicitly represented in mergedCriteria
        for (const requiredCustom of semanticCustomCriteria.filter((c) => c.required)) {
          const matched = mergedCriteria.find(
            (item) =>
              (item.criterionId != null && item.criterionId === requiredCustom.id) ||
              item.criterion.trim().toLowerCase() ===
                requiredCustom.description.trim().toLowerCase(),
          );
          if (!matched) {
            mergedCriteria.push({
              criterionId: requiredCustom.id,
              criterion: requiredCustom.description,
              met: false,
              status: 'inconclusive',
              evidence: 'Coordinator omitted this required custom criterion from evaluation results.',
            });
          }
        }

        const unmetRequired = mergedCriteria.filter(
          (c) => !c.met && !isOptionalCriterion(c),
        );
        const hasDeclaredCriteria =
          context.task.acceptanceCriteria.length > 0 || hasRequiredStructured;

        // Coordinator can downgrade, never override deterministic failures or approve with unmet/empty criteria
        if (
          coordEval.verdict === 'approved' &&
          unmetRequired.length === 0 &&
          (!hasDeclaredCriteria || mergedCriteria.length > 0)
        ) {
          return this.buildResult({
            taskId: context.task.id,
            verdict: 'completed',
            evalVerdict: 'approved',
            outcomeClass: 'accepted',
            attemptNumber,
            summary: scrubSensitiveStrings(coordEval.summary).slice(0, 3900),
            criteriaResults: mergedCriteria,
            missingEvidence: [],
            revisionFeedback: null,
            evaluatedBy,
          });
        }

        const coordMissing =
          unmetRequired.length > 0
            ? unmetRequired.map((c) => `${c.criterion}: ${c.evidence}`)
            : mergedCriteria.length === 0 && hasDeclaredCriteria
              ? ['Coordinator returned approved without any evaluated criteria results.']
              : mergedCriteria
                  .filter((c) => !c.met)
                  .map((c) => `${c.criterion}: ${c.evidence}`);

        const verdict =
          coordEval.verdict === 'failed'
            ? 'failed'
            : coordEval.verdict === 'blocked'
              ? 'blocked'
              : 'revision_required';
        const feedback =
          verdict === 'revision_required'
            ? scrubSensitiveStrings(
                coordEval.revisionFeedback ||
                  this.buildRevisionFeedback(
                    coordMissing.length > 0 ? coordMissing : [coordEval.summary],
                    mergedCriteria,
                  ),
              ).slice(0, 3900)
            : null;
        const summaryText =
          coordEval.verdict === 'approved' && coordMissing.length > 0
            ? `Coordinator approval rejected because required criteria remain unmet: ${coordMissing[0]}`
            : coordEval.summary;

        return this.buildResult({
          taskId: context.task.id,
          verdict,
          evalVerdict: coordEval.verdict === 'approved' ? 'revision_required' : coordEval.verdict,
          outcomeClass: verdict === 'revision_required' ? 'incomplete' : 'rejected',
          attemptNumber,
          summary: scrubSensitiveStrings(summaryText).slice(0, 3900),
          criteriaResults: mergedCriteria,
          missingEvidence: coordMissing,
          revisionFeedback: feedback,
          evaluatedBy,
          ...(verdict === 'failed' || verdict === 'blocked'
            ? { error: scrubSensitiveStrings(summaryText).slice(0, 3900) }
            : {}),
        });
      } catch (error) {
        const msg = scrubSensitiveStrings(
          error instanceof Error ? error.message : String(error),
        );
        this.logger.warn('Coordinator semantic evaluation unavailable', {
          taskId: context.task.id,
          error: msg,
        });

        const requiresSemanticEval =
          semanticCustomCriteria.some((c) => c.required) ||
          (!hasRequiredStructured && context.task.acceptanceCriteria.length > 0);
        if (requiresSemanticEval) {
          return this.buildResult({
            taskId: context.task.id,
            verdict: 'blocked',
            evalVerdict: 'blocked',
            outcomeClass: 'inconclusive',
            attemptNumber,
            summary: `Coordinator evaluation unavailable for required semantic criteria: ${msg}`.slice(
              0,
              3900,
            ),
            criteriaResults,
            missingEvidence: [`Coordinator unavailable: ${msg}`],
            revisionFeedback: null,
            evaluatedBy: 'deterministic',
            error: `Coordinator evaluation unavailable: ${msg}`.slice(0, 3900),
          });
        }

        // All required deterministic structured criteria already passed and no required semantic criteria existed
        return this.buildResult({
          taskId: context.task.id,
          verdict: 'completed',
          evalVerdict: 'approved',
          outcomeClass: 'accepted',
          attemptNumber,
          summary: `Deterministic criteria satisfied; optional coordinator semantic check skipped (${msg}).`.slice(
            0,
            3900,
          ),
          criteriaResults,
          missingEvidence: [],
          revisionFeedback: null,
          evaluatedBy: 'deterministic',
        });
      }
    }

    // 5. All deterministic criteria passed
    return this.buildResult({
      taskId: context.task.id,
      verdict: 'completed',
      evalVerdict: 'approved',
      outcomeClass: 'accepted',
      attemptNumber,
      summary: scrubSensitiveStrings(
        `All deterministic acceptance criteria satisfied (exitCode=${report.exitCode ?? 'null'}).`,
      ),
      criteriaResults,
      missingEvidence: [],
      revisionFeedback: null,
      evaluatedBy: 'deterministic',
    });
  }

  private async evaluateStructuredCriterion(
    criterion: AcceptanceCriterion,
    context: TaskDispatchContext,
    report: AgentReport,
  ): Promise<TaskEvaluationCriterionResult> {
    switch (criterion.kind) {
      case 'file_exists': {
        const target = criterion.targetPath?.trim() ?? '';
        const resolved = await this.resolveContainedPath(context.projectRootPath, target);
        if (!resolved.ok) {
          return {
            criterionId: criterion.id,
            criterion: criterion.description,
            met: false,
            status: 'not_met',
            evidence: resolved.reason,
          };
        }
        const exists = await this.checkFileExists(resolved.absPath);
        return {
          criterionId: criterion.id,
          criterion: criterion.description,
          met: exists,
          status: exists ? 'met' : 'not_met',
          evidence: exists
            ? `Verified file exists on disk: ${target}`
            : `Expected file does not exist: ${target}`,
        };
      }

      case 'file_modified': {
        const target = criterion.targetPath?.trim() ?? '';
        const resolved = await this.resolveContainedPath(context.projectRootPath, target);
        if (!resolved.ok) {
          return {
            criterionId: criterion.id,
            criterion: criterion.description,
            met: false,
            status: 'not_met',
            evidence: resolved.reason,
          };
        }
        const expectedRel = normalizePosixRelPath(
          path.relative(resolved.realRoot, resolved.absPath),
        );
        let matched: string | null = null;
        for (const reported of report.filesModified) {
          const normalized = await this.normalizeReportedPathToRelative(
            context.projectRootPath,
            resolved.realRoot,
            reported,
          );
          if (normalized && normalized === expectedRel) {
            matched = reported;
            break;
          }
        }
        return {
          criterionId: criterion.id,
          criterion: criterion.description,
          met: Boolean(matched),
          status: matched ? 'met' : 'not_met',
          evidence: matched
            ? `Reported modified file matches "${matched}".`
            : `Expected modified file "${criterion.targetPath}" not found within project root in report.filesModified.`,
        };
      }

      case 'command_executed': {
        const expected = (criterion.expectedCommand ?? '').trim().toLowerCase();
        const matched = report.commandsExecuted.find((cmd) =>
          cmd.toLowerCase().includes(expected),
        );
        return {
          criterionId: criterion.id,
          criterion: criterion.description,
          met: Boolean(matched),
          status: matched ? 'met' : 'not_met',
          evidence: matched
            ? `Observed executed command matching "${criterion.expectedCommand}": ${matched}`
            : `No executed command matching "${criterion.expectedCommand}" recorded.`,
        };
      }

      case 'test_passed': {
        const expected = criterion.expectedCommand?.trim().toLowerCase() || '';
        const matchingTests = expected
          ? report.testResults.filter((t) => t.name.toLowerCase().includes(expected))
          : report.testResults;
        if (matchingTests.length === 0) {
          return {
            criterionId: criterion.id,
            criterion: criterion.description,
            met: false,
            status: 'not_met',
            evidence: expected
              ? `No test result recorded matching "${criterion.expectedCommand}".`
              : 'No testResults recorded in AgentReport.',
          };
        }
        const failed = matchingTests.find((t) => !t.passed);
        if (failed) {
          return {
            criterionId: criterion.id,
            criterion: criterion.description,
            met: false,
            status: 'not_met',
            evidence: `Test "${failed.name}" failed: ${failed.summary}`,
          };
        }
        return {
          criterionId: criterion.id,
          criterion: criterion.description,
          met: true,
          status: 'met',
          evidence: `Verified ${matchingTests.length} passing test result(s).`,
        };
      }

      case 'output_contains': {
        const expected = (criterion.expectedText ?? '').trim().toLowerCase();
        const combined = `${report.summary}\n${report.rawOutputExcerpt}`.toLowerCase();
        const found = expected.length > 0 && combined.includes(expected);
        return {
          criterionId: criterion.id,
          criterion: criterion.description,
          met: found,
          status: found ? 'met' : 'not_met',
          evidence: found
            ? `Output contains expected text "${criterion.expectedText}".`
            : `Expected text "${criterion.expectedText}" not found in report summary or output excerpt.`,
        };
      }

      default:
        return {
          criterionId: criterion.id,
          criterion: criterion.description,
          met: false,
          status: 'inconclusive',
          evidence: 'Unsupported criterion kind for deterministic check.',
        };
    }
  }

  private evaluatePlainStringCriterion(
    criterion: string,
    report: AgentReport,
  ): TaskEvaluationCriterionResult {
    if (TEST_CLAIM_REGEX.test(criterion)) {
      const hasPassingTestResults =
        report.testResults.length > 0 && report.testResults.every((t) => t.passed);
      const hasVerificationCommand = report.commandsExecuted.some((cmd) =>
        VERIFICATION_CMD_REGEX.test(cmd),
      );
      if (!hasPassingTestResults && !hasVerificationCommand) {
        return {
          criterion,
          met: false,
          status: 'inconclusive',
          evidence:
            'Criterion requires passing tests/verification, but no passing testResults or matching verification command was recorded.',
        };
      }
    }

    const evidenceParts = [
      `exitCode=${report.exitCode ?? 'null'}`,
      ...(report.filesModified.length > 0
        ? [`filesModified=${report.filesModified.length}`]
        : []),
      ...(report.commandsExecuted.length > 0
        ? [`commandsExecuted=${report.commandsExecuted.length}`]
        : []),
      ...(report.testResults.length > 0 ? [`tests=${report.testResults.length}`] : []),
    ];
    return {
      criterion,
      met: true,
      status: 'met',
      evidence: `Execution completed cleanly (${evidenceParts.join(', ')}).`,
    };
  }

  private async resolvePathViaExistingAncestor(targetPath: string): Promise<string | null> {
    try {
      return await fs.realpath(targetPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        return null;
      }
    }

    const trailing: string[] = [];
    let current = path.resolve(targetPath);
    while (true) {
      const base = path.basename(current);
      const parent = path.dirname(current);
      if (parent === current) {
        return null;
      }
      if (!base || base === '.' || base === '..' || base.includes('\0')) {
        return null;
      }
      trailing.push(base);
      current = parent;

      try {
        const realAncestor = await fs.realpath(current);
        return path.join(realAncestor, ...trailing.reverse());
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
          return null;
        }
      }
    }
  }

  private async normalizeReportedPathToRelative(
    projectRootPath: string,
    realRoot: string,
    rawPath: string,
  ): Promise<string | null> {
    const trimmed = rawPath.trim();
    if (!trimmed || trimmed.includes('\0')) {
      return null;
    }

    if (
      path.isAbsolute(trimmed) ||
      path.win32.isAbsolute(trimmed) ||
      /^[a-zA-Z]:/.test(trimmed)
    ) {
      const candidate = path.resolve(trimmed);
      const resolvedTarget = await this.resolvePathViaExistingAncestor(candidate);
      if (!resolvedTarget || !isPathInsideRoot(realRoot, resolvedTarget, this.platform)) {
        return null;
      }
      return normalizePosixRelPath(path.relative(realRoot, resolvedTarget));
    }

    const contained = await this.resolveContainedPath(projectRootPath, trimmed);
    if (!contained.ok) {
      return null;
    }
    return normalizePosixRelPath(path.relative(contained.realRoot, contained.absPath));
  }

  private async resolveContainedPath(
    projectRootPath: string,
    relativeTarget: string,
  ): Promise<
    { ok: true; absPath: string; realRoot: string } | { ok: false; reason: string }
  > {
    if (
      !relativeTarget ||
      relativeTarget.includes('\0') ||
      path.isAbsolute(relativeTarget) ||
      path.win32.isAbsolute(relativeTarget)
    ) {
      return { ok: false, reason: `Invalid relative targetPath "${relativeTarget}".` };
    }

    let realRoot: string;
    try {
      realRoot = await fs.realpath(projectRootPath);
    } catch {
      return { ok: false, reason: `Project root does not exist: ${projectRootPath}` };
    }

    const candidate = path.resolve(realRoot, relativeTarget);
    if (!isPathInsideRoot(realRoot, candidate, this.platform)) {
      return {
        ok: false,
        reason: `Target path "${relativeTarget}" escapes project root.`,
      };
    }

    const realTarget = await this.resolvePathViaExistingAncestor(candidate);
    if (!realTarget) {
      return {
        ok: false,
        reason: `Target path "${relativeTarget}" could not be safely resolved.`,
      };
    }
    if (!isPathInsideRoot(realRoot, realTarget, this.platform)) {
      return {
        ok: false,
        reason: `Target path "${relativeTarget}" resolves via symlink outside project root.`,
      };
    }
    return { ok: true, absPath: realTarget, realRoot };
  }

  private buildRevisionFeedback(
    missingEvidence: string[],
    criteriaResults: TaskEvaluationCriterionResult[],
  ): string {
    const failedCriteria = criteriaResults
      .filter((c) => !c.met)
      .map((c) => `- ${c.criterion}: ${c.evidence}`);
    const lines = [
      'Evaluation did not accept the previous attempt. Address the following before completing:',
      ...missingEvidence.map((item) => `- ${item}`),
      ...(failedCriteria.length > 0 ? ['Unmet criteria:', ...failedCriteria] : []),
    ];
    return scrubSensitiveStrings(lines.join('\n')).slice(0, 3900);
  }

  private buildResult(params: {
    taskId: string;
    verdict: TaskOutcomeEvaluation['verdict'];
    evalVerdict: TaskEvaluationRecord['verdict'];
    outcomeClass: EvaluationOutcomeClass;
    attemptNumber: number;
    summary: string;
    criteriaResults: TaskEvaluationCriterionResult[];
    missingEvidence: string[];
    revisionFeedback: string | null;
    evaluatedBy: CoordinatorProviderId | 'deterministic' | 'user';
    error?: string | null;
  }): TaskOutcomeEvaluation {
    const evaluation = taskEvaluationRecordSchema.parse({
      taskId: params.taskId,
      verdict: params.evalVerdict,
      outcomeClass: params.outcomeClass,
      attemptNumber: params.attemptNumber,
      summary: params.summary || 'Evaluation completed.',
      criteriaResults: params.criteriaResults.slice(0, 30),
      missingEvidence: params.missingEvidence.slice(0, 30).map((m) => m.slice(0, 1000)),
      revisionFeedback: params.revisionFeedback,
      evaluatedBy: params.evaluatedBy,
      evaluatedAt: new Date().toISOString(),
    }) as TaskEvaluationRecord;

    return {
      verdict: params.verdict,
      evaluation,
      revisionFeedback: params.revisionFeedback,
      ...(params.error !== undefined
        ? { error: params.error }
        : params.verdict !== 'completed'
          ? { error: params.summary }
          : {}),
    };
  }
}
