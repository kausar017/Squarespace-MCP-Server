import type { WebsiteWorkflowService } from "../workflow/website-workflow.service.js";
import type { ClientBrief } from "../workflow/workflow-types.js";
import type { EditPlan, EditPlanStep } from "../understanding/semantic-types.js";
import type { ExecutionMetrics } from "../execution/execution-telemetry.js";
import type { BrowserOperationLock } from "../browser/browser-operation-lock.js";
import { logInfo, logError } from "../utils/logger.js";

export interface EditPlanExecutionOptions {
  websiteId: string;
  cms: string;
  brief: ClientBrief;
  designSpecification?: {
    source: "client_notes" | "human_analysis" | "external_vision_analysis";
    referenceDescription: string;
    visualHierarchy: string[];
    colors: Array<{ role: string; value: string; confidence: "specified" | "estimated" | "unknown" }>;
    typography: string[];
    spacingAndLayout: string[];
    components: string[];
    imagePlacements: string[];
    responsiveBehavior: string[];
    pixelComparisonVerified: boolean;
  };
  timeoutMs?: number;
  maxBrowserActions?: number;
}

export interface EditPlanExecutionResult {
  workflowId: string | null;
  status: "completed" | "partial" | "failed";
  limitations: string[];
  executedSteps: Array<{
    stepId: string;
    action: string;
    target: string;
    status: "succeeded" | "failed" | "skipped" | "unsupported";
    result?: unknown;
    error?: string;
  }>;
  executionMetrics: {
    totalSteps: number;
    succeeded: number;
    failed: number;
    skipped: number;
    durationMs: number;
  };
  qaReport?: {
    visualComparison: {
      passed: boolean;
      screenshotsCompared: number;
      differences: Array<{ element: string; difference: string }>;
    };
    functionalChecks: Array<{ check: string; passed: boolean; details: string }>;
  };
}

export class EditPlanExecutionService {
  constructor(
    private readonly workflowService: WebsiteWorkflowService,
    private readonly browserOperationLock: BrowserOperationLock,
  ) {}

  async executeEditPlan(
    editPlan: EditPlan,
    options: EditPlanExecutionOptions,
  ): Promise<EditPlanExecutionResult> {
    const startTime = Date.now();
    if (editPlan.websiteId !== options.websiteId) {
      throw new Error("The edit plan website ID does not match the selected website.");
    }

    const supportedActions = new Set(["create_section", "edit_text", "add_block"]);
    const unsupportedSteps = editPlan.steps.filter(
      (step) => !step.supported || !supportedActions.has(step.action),
    );
    if (editPlan.steps.length === 0 || editPlan.steps.length > 10 || unsupportedSteps.length > 0) {
      const unsupportedIds = new Set(unsupportedSteps.map((step) => step.id));
      const reason = editPlan.steps.length === 0
        ? "The edit plan contains no executable steps."
        : editPlan.steps.length > 10
          ? "Edit plans are limited to 10 workflow tasks per approved execution."
          : "The plan contains an operation that is unsupported by the verified native Text Block workflow.";
      return {
        workflowId: null,
        status: "failed",
        limitations: editPlan.steps.flatMap((step) => step.limitation ? [step.limitation] : []),
        executedSteps: editPlan.steps.map((step) => ({
          stepId: step.id,
          action: step.action,
          target: formatTarget(step),
          status: unsupportedIds.has(step.id) ? "unsupported" : "skipped",
          error: unsupportedIds.has(step.id) ? step.limitation ?? reason : reason,
        })),
        executionMetrics: {
          totalSteps: editPlan.steps.length,
          succeeded: 0,
          failed: 0,
          skipped: editPlan.steps.length - unsupportedSteps.length,
          durationMs: Date.now() - startTime,
        },
      };
    }

    logInfo("edit_plan_execution_started", {
      planId: editPlan.planId,
      steps: editPlan.steps.length,
      websiteId: options.websiteId,
    });

    const workflowTasks = this.convertEditPlanToWorkflowTasks(editPlan);

    const planInput = {
      cms: options.cms,
      website_id: options.websiteId,
      brief: options.brief,
      design_specification: options.designSpecification,
      tasks: workflowTasks,
    };

    const plannedWorkflow = await this.browserOperationLock.runExclusive(
      () => this.workflowService.planWorkflow(planInput),
    );

    const unsupportedTasks = plannedWorkflow.tasks.filter(t => t.status === "unsupported");
    if (unsupportedTasks.length > 0) {
      logError("edit_plan_unsupported_tasks", undefined, {
        unsupported: unsupportedTasks.map(t => ({ action: t.action, limitation: t.limitation })),
      });
      return {
        workflowId: plannedWorkflow.workflowId,
        status: "failed",
        limitations: unsupportedTasks.map((task) => task.limitation ?? "The workflow adapter does not support this operation."),
        executedSteps: editPlan.steps.map((step) => ({
          stepId: step.id,
          action: step.action,
          target: formatTarget(step),
          status: "unsupported",
          error: plannedWorkflow.tasks.find((task) => task.action === this.mapEditActionToWorkflowAction(step.action))?.limitation
            ?? "The workflow adapter does not support this operation.",
        })),
        executionMetrics: {
          totalSteps: editPlan.steps.length,
          succeeded: 0,
          failed: 0,
          skipped: editPlan.steps.length,
          durationMs: Date.now() - startTime,
        },
      };
    }

    const approvalTaskIds = plannedWorkflow.tasks
      .filter((task) => task.approvalRequired)
      .map((task) => task.id);
    if (approvalTaskIds.length > 0) {
      await this.workflowService.approveTasks({
        workflow_id: plannedWorkflow.workflowId,
        plan_fingerprint: plannedWorkflow.fingerprint,
        task_ids: approvalTaskIds,
      });
    }

    let executionResult;
    try {
      executionResult = await this.workflowService.executeWorkflow({
        workflow_id: plannedWorkflow.workflowId,
        max_tasks: Math.max(1, plannedWorkflow.tasks.length),
        timeout_ms: options.timeoutMs ?? 180000,
        max_browser_actions: options.maxBrowserActions ?? 100,
        retry_failed_read_only: false,
      });
    } catch (error) {
      logError("edit_plan_execution_failed", error, {
        workflowId: plannedWorkflow.workflowId,
      });
      return {
        workflowId: plannedWorkflow.workflowId,
        status: "failed",
        limitations: [],
        executedSteps: this.mapExecutionErrors(editPlan, error),
        executionMetrics: {
          totalSteps: editPlan.steps.length,
          succeeded: 0,
          failed: editPlan.steps.length,
          skipped: 0,
          durationMs: Date.now() - startTime,
        },
      };
    }

    return this.buildExecutionResult(plannedWorkflow.workflowId, editPlan, executionResult, Date.now() - startTime);
  }

  private convertEditPlanToWorkflowTasks(
    editPlan: EditPlan,
  ): Array<{
    action: string;
    page_id?: string;
    section_id?: string;
    block_id?: string;
    text?: string;
    background_color?: string;
    text_color?: string;
    confirm_potentially_live_save?: boolean;
  }> {
    const tasks: Array<{
      action: string;
      page_id?: string;
      section_id?: string;
      block_id?: string;
      text?: string;
      background_color?: string;
      text_color?: string;
      confirm_potentially_live_save?: boolean;
    }> = [];

    for (const step of editPlan.steps) {
      const workflowAction = this.mapEditActionToWorkflowAction(step.action);
      const task = this.convertStepToTask(step, workflowAction);
      if (task) {
        tasks.push(task);
      }
    }

    return tasks;
  }

  private mapEditActionToWorkflowAction(editAction: string): string {
    const actionMap: Record<string, string> = {
      "create_section": "add_text_section",
      "edit_text": "edit_text_block",
      "add_block": "add_block",
    };
    return actionMap[editAction] || editAction;
  }

  private convertStepToTask(
    step: EditPlanStep,
    workflowAction: string,
  ): {
    action: string;
    page_id?: string;
    section_id?: string;
    block_id?: string;
    text?: string;
    background_color?: string;
    text_color?: string;
    confirm_potentially_live_save?: boolean;
  } | null {
    const task: {
      action: string;
      page_id?: string;
      section_id?: string;
      block_id?: string;
      text?: string;
      background_color?: string;
      text_color?: string;
      confirm_potentially_live_save?: boolean;
    } = {
      action: workflowAction,
    };

    task.page_id = step.target.pageId;
    if (workflowAction !== "add_text_section" && step.target.sectionId) {
      task.section_id = step.target.sectionId;
    }
    if (step.target.blockId) task.block_id = step.target.blockId;

    // Extract text from payload
    if (typeof step.payload.text === "string") task.text = step.payload.text;
    if (typeof step.payload.backgroundColor === "string") task.background_color = step.payload.backgroundColor;
    if (typeof step.payload.textColor === "string") task.text_color = step.payload.textColor;

    return task;
  }

  private mapExecutionErrors(
    editPlan: EditPlan,
    error: unknown,
  ): Array<{
    stepId: string;
    action: string;
    target: string;
    status: "failed";
    error: string;
  }> {
    const errorMessage = error instanceof Error ? error.message : "Unknown error";
    return editPlan.steps.map(step => ({
      stepId: step.id,
      action: step.action,
      target: `${step.target.pageId}${step.target.sectionId ? `:${step.target.sectionId}` : ""}${step.target.blockId ? `:${step.target.blockId}` : ""}`,
      status: "failed" as const,
      error: errorMessage,
    }));
  }

  private buildExecutionResult(
    workflowId: string,
    editPlan: EditPlan,
    executionResult: {
      workflowId: string;
      status: string;
      executedTaskIds: string[];
      executedTasks: Array<{
        taskId: string;
        action: string;
        toolName: string | null;
        result: unknown;
      }>;
      executionMetrics: ExecutionMetrics;
      tasks: Array<{
        id: string;
        action: string;
        toolName: string | null;
        stage: string;
        pageId: string | null;
        status: string;
        approvalRequired: boolean;
        approved: boolean;
        attempts: number;
        error: string | null;
      }>;
    },
    durationMs: number,
  ): EditPlanExecutionResult {
    const executedTasksById = new Map(
      executionResult.executedTasks.map((task) => [task.taskId, task]),
    );
    const executedSteps = editPlan.steps.map((step, index) => {
      const plannedTask = executionResult.tasks[index];
      const executedTask = plannedTask ? executedTasksById.get(plannedTask.id) : undefined;
      const stepStatus: EditPlanExecutionResult["executedSteps"][number]["status"] =
        plannedTask?.status === "succeeded"
        ? "succeeded"
        : plannedTask?.status === "unsupported"
          ? "unsupported"
          : plannedTask?.status === "pending" || plannedTask?.status === "blocked"
            ? "skipped"
            : "failed";
      const stepError = plannedTask?.error ?? "";

      return {
        stepId: step.id,
        action: step.action,
        target: formatTarget(step),
        status: stepStatus,
        ...(executedTask ? { result: executedTask.result } : {}),
        error: stepError,
      };
    });

    const succeeded = executedSteps.filter(s => s.status === "succeeded").length;
    const failed = executedSteps.filter(s => s.status === "failed").length;
    const skipped = executedSteps.filter(s => s.status === "skipped").length;

    return {
      workflowId,
      status: failed === 0 && skipped === 0
        ? editPlan.steps.some((step) => Boolean(step.limitation))
          ? "partial"
          : "completed"
        : succeeded > 0
          ? "partial"
          : "failed",
      limitations: editPlan.steps.flatMap((step) => step.limitation ? [step.limitation] : []),
      executedSteps,
      executionMetrics: {
        totalSteps: editPlan.steps.length,
        succeeded,
        failed,
        skipped,
        durationMs,
      },
    };
  }

  async runVisualQA(
    workflowId: string,
    websiteId: string,
    beforeSnapshots: string[],
    afterSnapshots: string[],
  ): Promise<{
    visualComparison: {
      status: "not_run";
      passed: boolean;
      screenshotsCompared: number;
      differences: Array<{ element: string; difference: string }>;
    };
    functionalChecks: Array<{ check: string; passed: boolean; details: string }>;
  }> {
    logInfo("edit_plan_visual_qa_started", {
      workflowId,
      websiteId,
    });

    void beforeSnapshots;
    void afterSnapshots;
    return {
      visualComparison: {
        status: "not_run",
        passed: false,
        screenshotsCompared: 0,
        differences: [{
          element: "Visual comparison",
          difference: "No screenshot comparison implementation is configured.",
        }],
      },
      functionalChecks: [{
        check: "Visual QA",
        passed: false,
        details: "No visual or functional checks were executed.",
      }],
    };
  }
}

function formatTarget(step: EditPlanStep): string {
  return `${step.target.pageId}${step.target.sectionId ? `:${step.target.sectionId}` : ""}${step.target.blockId ? `:${step.target.blockId}` : ""}`;
}