import { queueProjectRequest } from '../composer/composer.js';

export function documentProjectFeatures(project) {
  if (!project?.id || !project.dir) return;

  return queueProjectRequest(project.id, [
    'Build and maintain the project feature documentation in English. Write the files in the selected checkout and leave them ready for review.',
    `Selected checkout: ${JSON.stringify(project.dir)}`,
    'Inventory the user-facing features across apps, services, roles, and platforms in this project. Use the project knowledge search, product specifications, repository instructions, routes and UI entry points, configuration, source code, and existing tests. Compare these sources at the checkout version. For a multi-repository project, record the revision of each repository you inspected. Use ticket details where available and record any conflicts or gaps.',
    'Reuse the canonical feature documentation and its index where they exist. Otherwise create docs/features/README.md and one Markdown page per feature under docs/features/. Use stable feature names. Keep the index complete and link related features. Keep the changelog for historical entries and the feature pages for current behavior.',
    'Write each feature so another QA engineer can reproduce it from start to finish. Record who can use it, where it starts, version and environment, platform and role gates, supported methods, prerequisites, exact user steps and expected results, and the resulting state. Cover alternatives, boundary cases, errors, retries, and recovery. Cite repository paths and test cases for the behavior you describe.',
    'Follow cross-app and cross-service flows as one feature. Document every handoff, who triggers it, what the user sees, and the final observable outcome. For example, document supported authentication methods and platform limits, invitation delivery, link or deep-link handling, manual or automatic code entry, and the resulting account state if present in this project.',
    'When subagents are available, divide independent product areas among as many agents as useful. Give each agent its own feature pages. Have them return evidence and gaps. Wait for their work, reconcile shared flows, check source references, and update the central index yourself. Otherwise work through the same inventory in the current session.',
    'Mark behavior verified in a real flow, behavior supported by code or tests, and unresolved behavior with its source or blocker. Use local or designated test environments and redact secrets from captured evidence. Limit file edits to documentation.',
    'Before finishing, reconcile the index with the inventory and check its links. Report the files written, features documented, what was verified at runtime, and any features or variants still unresolved.',
  ].join('\n'), { label: 'Document project features' });
}
