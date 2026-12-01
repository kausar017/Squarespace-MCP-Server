import assert from "node:assert/strict";
import test from "node:test";
import { BrowserOperationLock } from "../browser/browser-operation-lock.js";
import { EditPlanExecutionService } from "./edit-plan-execution.service.js";
import type { EditPlan } from "../understanding/semantic-types.js";

const brief = {
  businessType: "Portfolio",
  websiteGoals: ["Showcase work"],
  targetAudience: ["Potential clients"],
  requiredPages: [{
    name: "Home",
    purpose: "Introduce the portfolio",
    sections: [{ name: "Hero", goal: "Introduce the work" }],
  }],
  requiredFeatures: [],
  contentRequirements: [],
  designPreferences: [],
  assetRequirements: [],
  responsiveRequirements: [],
  openQuestions: [],
};

function editPlan(action: EditPlan["steps"][number]["action"] = "create_section"): EditPlan {
  return {
    planId: "plan-1",
    websiteId: "site-1",
    naturalLanguageRequest: "Add a homepage text section",
    targetResolution: {
      query: "homepage text section",
      candidates: [],
      primaryTarget: null,
      isAmbiguous: false,
      requiresClarification: false,
    },
    steps: [{
      id: "step-1",
      order: 1,
      action,
      target: { pageId: "home-1", sectionId: "section-1" },
      description: "Add text",
      payload: {
        text: "Portfolio introduction",
        backgroundColor: "#FFFFFF",
        textColor: "#000000",
      },
      requiredScopes: ["content.section.create", "content.save"],
      estimatedBrowserActions: 12,
      supported: true,
    }],
    totalEstimatedBrowserActions: 12,
    requiredApprovals: [],
    warnings: [],
    unsupportedOperations: [],
    createdAt: new Date().toISOString(),
  };
}

test("edit plan execution routes text work through approval and preserves design limitations", async () => {
  const events: string[] = [];
  let plannedTasks: unknown;
  const plan = editPlan();
  plan.steps[0]!.limitation = "Creates a text section only; hero buttons and visual styling are not verified.";
  const workflow = {
    async planWorkflow(input: { tasks: unknown }) {
      events.push("plan");
      plannedTasks = input.tasks;
      return {
        workflowId: "workflow-1",
        fingerprint: "a".repeat(64),
        tasks: [{
          id: "task-1",
          action: "add_text_section",
          approvalRequired: true,
          status: "pending",
          limitation: null,
        }],
      };
    },
    async approveTasks(input: { task_ids: string[] }) {
      events.push("approve");
      assert.deepEqual(input.task_ids, ["task-1"]);
      return { approvedTaskIds: ["task-1"] };
    },
    async executeWorkflow(input: { max_tasks: number }) {
      events.push("execute");
      assert.equal(input.max_tasks, 1);
      return {
        workflowId: "workflow-1",
        status: "completed",
        executedTaskIds: ["task-1"],
        executedTasks: [{
          taskId: "task-1",
          action: "add_text_section",
          toolName: "add_text_section",
          result: { saved: true, verified: true, published: false },
        }],
        tasks: [{
          id: "task-1",
          action: "add_text_section",
          toolName: "add_text_section",
          stage: "construction",
          pageId: "home-1",
          status: "succeeded",
          approvalRequired: true,
          approved: true,
          attempts: 1,
          error: null,
        }],
        executionMetrics: {
          status: "succeeded",
          totalDurationMs: 1,
          browserActionCount: 1,
          domInspectionCount: 1,
          screenshotCount: 0,
          explicitWaitDurationMs: 0,
          retryCount: 0,
          stageDurationsMs: {},
        },
      };
    },
  };
  const service = new EditPlanExecutionService(
    workflow as never,
    new BrowserOperationLock(),
  );

  const result = await service.executeEditPlan(plan, {
    websiteId: "site-1",
    cms: "squarespace",
    brief,
  });

  assert.deepEqual(events, ["plan", "approve", "execute"]);
  assert.deepEqual(plannedTasks, [{
    action: "add_text_section",
    page_id: "home-1",
    text: "Portfolio introduction",
    background_color: "#FFFFFF",
    text_color: "#000000",
  }]);
  assert.equal(result.status, "partial");
  assert.deepEqual(result.limitations, [
    "Creates a text section only; hero buttons and visual styling are not verified.",
  ]);
  assert.equal(result.executedSteps[0]?.status, "succeeded");
});

test("unsupported edit-plan actions fail closed before planning or approval", async () => {
  let workflowCalls = 0;
  const workflow = {
    async planWorkflow() {
      workflowCalls += 1;
      throw new Error("Unsupported operations must not reach workflow planning.");
    },
  };
  const service = new EditPlanExecutionService(
    workflow as never,
    new BrowserOperationLock(),
  );
  const plan = editPlan("edit_button");
  plan.steps[0]!.supported = false;
  plan.steps[0]!.limitation = "Button block editing is not verified.";

  const result = await service.executeEditPlan(plan, {
    websiteId: "site-1",
    cms: "squarespace",
    brief,
  });

  assert.equal(workflowCalls, 0);
  assert.equal(result.workflowId, null);
  assert.equal(result.status, "failed");
  assert.equal(result.executedSteps[0]?.status, "unsupported");
  assert.match(result.executedSteps[0]?.error ?? "", /not connected to a verified/);
});

test("a denied human approval prevents workflow execution", async () => {
  let executeCalls = 0;
  const workflow = {
    async planWorkflow() {
      return {
        workflowId: "workflow-1",
        fingerprint: "a".repeat(64),
        tasks: [{
          id: "task-1",
          action: "add_text_section",
          approvalRequired: true,
          status: "pending",
          limitation: null,
        }],
      };
    },
    async approveTasks() {
      throw new Error("Approval was declined.");
    },
    async executeWorkflow() {
      executeCalls += 1;
      throw new Error("Execution is forbidden after approval rejection.");
    },
  };
  const service = new EditPlanExecutionService(
    workflow as never,
    new BrowserOperationLock(),
  );

  await assert.rejects(
    service.executeEditPlan(editPlan(), {
      websiteId: "site-1",
      cms: "squarespace",
      brief,
    }),
    /Approval was declined/,
  );
  assert.equal(executeCalls, 0);
});

test("edit-plan execution rejects a website mismatch before accessing the workflow", async () => {
  const workflow = {
    async planWorkflow() {
      throw new Error("The mismatched website must fail before workflow access.");
    },
  };
  const service = new EditPlanExecutionService(
    workflow as never,
    new BrowserOperationLock(),
  );
  await assert.rejects(
    service.executeEditPlan(editPlan(), {
      websiteId: "other-site",
      cms: "squarespace",
      brief,
    }),
    /website ID does not match/,
  );
});

test("unimplemented visual QA returns not-run evidence instead of success", async () => {
  const service = new EditPlanExecutionService(
    {} as never,
    new BrowserOperationLock(),
  );
  const report = await service.runVisualQA("workflow-1", "site-1", ["before"], ["after"]);

  assert.equal(report.visualComparison.status, "not_run");
  assert.equal(report.visualComparison.passed, false);
  assert.equal(report.visualComparison.screenshotsCompared, 0);
  assert.equal(report.functionalChecks[0]?.passed, false);
});
