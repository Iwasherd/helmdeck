import deck from '../../shared/ipc/deck.js';
import { sessionState } from '../../entities/session/session.js';
import { addInfo } from '../chat/ledger.js';
import { queueProjectRequest } from '../composer/composer.js';

const runs = new Map();
const uiChecks = ['ui-layout', 'ui-text', 'ui-interaction', 'ui-performance'];
const checkKinds = ['feature', 'boundary', 'related', 'end-to-end', 'regression', ...uiChecks];

function hasText(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

function validatePlan(plan) {
  if (!['ticket', 'version', 'environment', 'impact'].every((field) => hasText(plan?.[field])) || !Array.isArray(plan.checks)) {
    throw new Error('The plan needs a ticket, version, environment, impact analysis, and checks.');
  }
  if (!Array.isArray(plan.featureDocs) || !plan.featureDocs.length || !plan.featureDocs.every(hasText)) {
    throw new Error('The plan needs saved feature documentation in featureDocs.');
  }
  if ([plan.ui, plan.crossService].some((scope) => typeof scope?.applicable !== 'boolean' || !hasText(scope.reason))) {
    throw new Error('The plan must explain its UI and cross-service scope.');
  }
  const ids = new Set();
  for (const check of plan.checks) {
    if (!check || !checkKinds.includes(check.kind) || ids.has(check.id) || !['id', 'criterion', 'method', 'expected'].every((field) => hasText(check[field]))) {
      throw new Error('Each planned check needs a unique ID, kind, criterion, method, and expected result.');
    }
    ids.add(check.id);
  }
  if (!plan.checks.some((check) => check.kind === 'feature') || !plan.checks.some((check) => check.kind === 'regression')) {
    throw new Error('The plan needs checks for the ticket and project-wide regression.');
  }
  if (plan.ui.applicable && uiChecks.some((kind) => !plan.checks.some((check) => check.kind === kind))) {
    throw new Error('The UI plan needs layout, text readability, interaction, and responsiveness checks.');
  }
  if (plan.crossService.applicable && !plan.checks.some((check) => check.kind === 'end-to-end')) {
    throw new Error('The plan needs an end-to-end check for the cross-service journey.');
  }
}

async function verifyFeatureDocs(checkout, paths) {
  for (const relativePath of new Set(paths)) {
    const parts = relativePath.split('/');
    if (/[\\:\u0000]/.test(relativePath) || parts.some((part) => ['', '.', '..', '.git'].includes(part)) || relativePath.startsWith('.deck/qa-runs/')) {
      throw new Error('Feature documentation paths must point to durable files in the selected checkout.');
    }
    let path = checkout;
    for (const [index, part] of parts.entries()) {
      const entries = await deck.readDir(path).catch(() => []);
      const entry = entries.find(({ name }) => name === part);
      const directory = index < parts.length - 1;
      if (!entry || entry.isSymlink || (directory ? !entry.isDir : entry.isDir || !(entry.size > 0))) {
        throw new Error(`Feature documentation is missing or unreadable at ${relativePath}.`);
      }
      path = `${path}/${part}`;
    }
    const { content } = await deck.readFile(path).catch(() => ({}));
    if (!hasText(content)) throw new Error(`Feature documentation is missing or unreadable at ${relativePath}.`);
  }
}

function summarizeReport(plan, report) {
  if (!Array.isArray(report?.results)) throw new Error('The report needs a result for each planned check.');
  const pending = new Set(plan.checks.map((check) => check.id));
  let failed = 0;
  let blocked = 0;
  for (const row of report.results) {
    if (!row || !pending.delete(row.id)) throw new Error('The report has an unknown or duplicate check ID.');
    if (row.status === 'passed' || row.status === 'failed') {
      if (!hasText(row.evidence)) throw new Error(`Check ${row.id} needs execution evidence.`);
      if (row.status === 'failed') failed += 1;
    } else if ((row.status === 'blocked' || row.status === 'skipped') && hasText(row.reason)) {
      blocked += 1;
    } else {
      throw new Error(`Check ${row.id} needs a valid status and a reason if skipped or blocked.`);
    }
  }
  if (pending.size) throw new Error(`Missing results for ${[...pending].join(', ')}.`);
  if (plan.ui.applicable) {
    const uiIds = new Set(plan.checks.filter((check) => uiChecks.includes(check.kind)).map((check) => check.id));
    const observedUiIds = new Set(report.results.filter((row) => uiIds.has(row.id) && ['passed', 'failed'].includes(row.status)).map((row) => row.id));
    if (!Array.isArray(report.uiRecommendations) || report.uiRecommendations.some((item) => (
      !observedUiIds.has(item?.checkId) || !['observation', 'suggestion', 'rationale'].every((field) => hasText(item[field]))
    ))) {
      throw new Error('The UI report needs a recommendations list. Each recommendation needs an observed UI check, issue, suggestion, and rationale.');
    }
  }
  if (blocked) return `QA incomplete. ${blocked} checks skipped or blocked, ${failed} failed.`;
  if (failed) return `QA failed. ${failed} of ${plan.checks.length} checks failed.`;
  return `QA passed. ${plan.checks.length} planned checks reported with evidence.`;
}

function queuePhase(projectId, run, prompt, label) {
  run.onStatus = (status) => {
    if (status !== 'delivered') return;
    run.onStatus = null;
    run.delivered = true;
  };
  queueProjectRequest(projectId, prompt.join('\n'), { label, onStatus: run.onStatus });
}

export async function startProjectQa(projectId, { saveTests = false } = {}) {
  if (!projectId) return;
  const current = runs.get(projectId);
  if (current && (!current.onStatus || sessionState(projectId).requestQueue.some((item) => item.onStatus === current.onStatus))) return;
  const run = { saveTests };
  runs.set(projectId, run);
  try {
    Object.assign(run, await deck.prepareProjectQa(projectId));
    const directory = `${run.base}/.deck/qa-runs/${globalThis.crypto.randomUUID()}`;
    run.planPath = `${directory}/plan.json`;
    run.reportPath = `${directory}/report.json`;
    queuePhase(projectId, run, [
      'Analyze and document the QA plan for this checkout. This turn is for planning only. End the turn after saving the plan. Helmdeck will issue the test execution request separately.',
      `Checkout: ${JSON.stringify(run.checkout)}`,
      `QA profile: ${JSON.stringify(run.profile)}`,
      `Save the plan at: ${JSON.stringify(run.planPath)}`,
      'Read the linked ticket or the ticket named by the user and its acceptance criteria. If they are unclear, use kb_search and kb_get in the project knowledge base. If the ticket is missing, ambiguous, or lacks readable criteria, ask the user for its link, key, or text. Wait for the reply, then finish the planning phase.',
      'Load project context from its knowledge base, specifications, repository instructions, existing QA evidence and test suites. Inspect the checkout diff and trace changed behavior through callers, dependencies, shared contracts and data paths. List related user journeys that could break, why, and how the plan covers them. Identify the version, environment, roles, fixtures, skip conditions and prerequisites.',
      'Before saving the plan, create or update durable, English feature specifications for the affected feature and related journeys in the selected checkout. Reuse the project’s canonical feature documentation and its index. If no feature catalog exists, use docs/features/README.md and one page per feature. Keep the changelog as a separate record of changes. A feature specification must describe the whole current behavior for future readers.',
      'Document the feature’s scope, exact entry points and user steps, prerequisites, roles, product and platform variants, availability gates, integrations and handoffs, state changes, timing, error and recovery paths, and current limitations. Trace each relevant branch, including invite or verification email, links and deep links, manual or automatic code entry, and fallbacks when applicable. Cite checkout paths and test evidence. Label implementation observations, intended behavior, mismatches, and unverified claims with their basis. Preserve documented requirements and flag contradictory evidence.',
      'Plan checks for each acceptance criterion, relevant edge and failure cases, affected neighboring journeys, allowed and denied roles when applicable, and standard project-wide regression. Give distinct IDs to required manual and automated checks. Specify the exact action or command and proof to save for each check. Include known blockers and exclusions with reasons.',
      'When a journey crosses services or apps, plan one end-to-end check for the whole journey. List each handoff, the shared test data or identity, and the final user-visible outcome. For example, plan sign-up, receipt in the test inbox, opening the confirmation link, and checking the resulting account state as one connected flow.',
      'For affected UI, plan real browser or device checks. Check spacing, alignment, overlap, clipping and relevant viewport sizes. Check readable text, clear labels and errors, contrast and affected loading or empty states. Try the actual actions at each step and look for overlays, unnecessary elements, confusing placement, and other friction that blocks or slows the user. Repeat key interactions to check for delays, freezes, and visible lag. Specify screenshots, timings, or traces as evidence. Use project performance limits when defined.',
      `Write all QA documentation in English. Create the plan directory and write JSON with fields ticket, version, environment, impact, featureDocs, ui, crossService, and checks. In featureDocs, list the checkout-relative paths to the saved feature specifications. Both ui and crossService have applicable (boolean) and reason (scope and why). Each check needs id, criterion, kind (${checkKinds.join(', ')}), method (action or command and required evidence), and expected. Include every UI check kind when ui.applicable is true and an end-to-end check when crossService.applicable is true. Publish links to the plan and specifications in chat. During planning only inspect files and write the plan and the feature documentation.`,
    ], 'QA — analyze and save test plan');
  } catch (error) {
    runs.delete(projectId);
    addInfo(projectId, `QA could not start. ${error.message}`);
  }
}

async function finishPhase(projectId, run) {
  run.delivered = false;
  try {
    if (run.plan) {
      const { content } = await deck.readFile(run.reportPath).catch(() => ({}));
      if (!content) throw new Error('The agent did not save a readable QA report.');
      const summary = summarizeReport(run.plan, JSON.parse(content));
      runs.delete(projectId);
      addInfo(projectId, summary, { link: run.reportPath });
      return;
    }

    const { content } = await deck.readFile(run.planPath).catch(() => ({}));
    if (!content) {
      if (!run.waiting) addInfo(projectId, 'QA is waiting for the saved test plan. Reply in chat if the agent needs the ticket or its criteria.');
      run.waiting = true;
      run.delivered = true;
      return;
    }
    const plan = JSON.parse(content);
    validatePlan(plan);
    await verifyFeatureDocs(run.checkout, plan.featureDocs);
    run.plan = plan;
    addInfo(projectId, `QA plan saved for ${plan.ticket}. ${plan.checks.length} checks planned.`, { link: run.planPath });
    queuePhase(projectId, run, [
      'Execute the saved QA plan. Keep the planned IDs and use the required check methods and evidence.',
      `Read the plan at: ${JSON.stringify(run.planPath)}`,
      `Checkout: ${JSON.stringify(run.checkout)}`,
      `QA profile: ${JSON.stringify(run.profile)}`,
      `QA profile working directory: ${JSON.stringify(run.base)}`,
      'Confirm the checkout version and environment match the plan before execution. If a mismatch prevents a planned check, record it as blocked.',
      run.saveTests
        ? 'Add or extend durable regression tests in the checkout. Verify that the normal test runner discovers them. Leave changes for review.'
        : 'Reuse the QA profile. If absent, create it from standard project commands and have it print QA_REPORT=<absolute path> and QA_STATUS=passed, partial, failed, or blocked. Run it with Bash in the given working directory, passing the checkout as the first argument. Leave implementation and tests unchanged.',
      'Use test accounts and fixtures. Run the planned checks and project-wide regression. Wait for all planned commands and background checks to finish. Save execution evidence near the plan, including the commands, actual results and any failures.',
      'Run each cross-service journey from its real entry point through every planned handoff with the same test identity or data. Verify the final user-visible outcome. A missing handoff blocks the whole end-to-end check.',
      'Record applicable skipped tests and missing fixtures as skipped or blocked, with reasons. For each planned ID, save one result with id, status (passed, failed, skipped or blocked), and evidence (actual outcome and a log or artifact reference) or reason (for skipped or blocked checks). Keep manual evidence and automated evidence tied to their planned IDs.',
      'For affected UI, include a uiRecommendations array in the report. Each recommendation needs checkId, observation, suggestion, and rationale for how the change helps the user. Ground it in observed usability friction and suggest an actionable change when supported. Use an empty array if the checks support no recommendation. Use acceptance criteria and observed defects for the QA verdict.',
      'Update the feature specifications listed in featureDocs with facts learned from execution before saving the report. Cite check IDs and evidence, distinguish observed behavior and known gaps from intended behavior, and retain the full feature description and the separate changelog.',
      'Write the report, test names and descriptions, and any other QA documentation in English. Preserve original UI strings and raw evidence as captured.',
      `Write JSON with a results array at: ${JSON.stringify(run.reportPath)}. Link to it in chat and summarize the ticket, version, results, and the most useful UI recommendations when present.`,
    ], 'QA — execute saved test plan');
  } catch (error) {
    runs.delete(projectId);
    addInfo(projectId, `QA incomplete. ${error.message}`);
  }
}

deck.onSessionEvent((projectId, event) => {
  const run = runs.get(projectId);
  if (!run?.delivered) return;
  if (event.type === 'deck:error' || (event.type === 'result' && event.subtype && event.subtype !== 'success')) {
    runs.delete(projectId);
    addInfo(projectId, 'QA incomplete. The agent turn ended before verification.');
  } else if (event.type === 'result') {
    void finishPhase(projectId, run);
  }
});
