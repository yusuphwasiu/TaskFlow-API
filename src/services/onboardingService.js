import {
  ONBOARDING_STATUS,
  ONBOARDING_STEPS,
  SAMPLE_PROJECT_STEP_ID,
  SAMPLE_PROJECT_TEMPLATE,
  STEP_LOAD_TIMEOUT_MS,
} from '../constants/onboarding.js';

function withTimeout(promise, timeoutMs, message) {
  let timer;

  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), timeoutMs);
  });

  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function createDefaultStepLoader(steps) {
  return async function loadStepContent(stepId) {
    const step = steps.find((candidate) => candidate.id === stepId);

    if (!step) {
      throw new Error(`Unknown onboarding step: ${stepId}`);
    }

    return { ...step, instructions: [...step.instructions] };
  };
}

async function loadDefaultSampleProject() {
  return {
    ...SAMPLE_PROJECT_TEMPLATE,
    tasks: SAMPLE_PROJECT_TEMPLATE.tasks.map((task) => ({ ...task })),
  };
}

/**
 * Onboarding service: tracks each user's wizard progress and their workspace projects.
 *
 * Options:
 * - steps: ordered step definitions (defaults to ONBOARDING_STEPS)
 * - stepLoader: async (stepId) => step content
 * - sampleProjectLoader: async () => sample project template
 * - stepLoadTimeoutMs: maximum time a step (or the sample project) may take to load
 */
export function createOnboardingService(options = {}) {
  const steps = options.steps ?? ONBOARDING_STEPS;
  const stepLoader = options.stepLoader ?? createDefaultStepLoader(steps);
  const sampleProjectLoader = options.sampleProjectLoader ?? loadDefaultSampleProject;
  const stepLoadTimeoutMs = options.stepLoadTimeoutMs ?? STEP_LOAD_TIMEOUT_MS;

  const progressByUser = new Map();
  const projectsByUser = new Map();

  function getStepIndex(stepId) {
    return steps.findIndex((step) => step.id === stepId);
  }

  function getRecord(userId) {
    return (
      progressByUser.get(userId) ?? {
        status: ONBOARDING_STATUS.NOT_STARTED,
        completedSteps: [],
        updatedAt: null,
      }
    );
  }

  function saveRecord(userId, record) {
    progressByUser.set(userId, { ...record, updatedAt: new Date().toISOString() });
  }

  // The first step the user has not completed yet, or null when all are done
  function getPendingStep(record) {
    return steps.find((step) => !record.completedSteps.includes(step.id)) ?? null;
  }

  // Returns the step the user must complete first when `stepId` is ahead of their progress
  function getSkippedStep(record, stepId) {
    const pendingStep = getPendingStep(record);

    if (pendingStep && getStepIndex(stepId) > getStepIndex(pendingStep.id)) {
      return { id: pendingStep.id, title: pendingStep.title };
    }

    return null;
  }

  function markInProgress(userId, record) {
    if (
      record.status === ONBOARDING_STATUS.COMPLETED ||
      record.status === ONBOARDING_STATUS.IN_PROGRESS
    ) {
      return record;
    }

    const updated = { ...record, status: ONBOARDING_STATUS.IN_PROGRESS };
    saveRecord(userId, updated);
    return updated;
  }

  function getProgress(userId) {
    const record = getRecord(userId);
    const pendingStep = getPendingStep(record);

    return {
      status: record.status,
      currentStepId: pendingStep ? pendingStep.id : null,
      completedSteps: [...record.completedSteps],
      totalSteps: steps.length,
      steps: steps.map((step, index) => ({
        id: step.id,
        title: step.title,
        position: index + 1,
        completed: record.completedSteps.includes(step.id),
      })),
      updatedAt: record.updatedAt,
    };
  }

  async function loadStep(userId, stepId) {
    const index = getStepIndex(stepId);

    if (index === -1) {
      return { error: 'Step not found' };
    }

    const record = getRecord(userId);
    const skippedStep = getSkippedStep(record, stepId);

    if (skippedStep) {
      return { error: 'Step skipped', pendingStep: skippedStep };
    }

    const content = await withTimeout(
      Promise.resolve().then(() => stepLoader(stepId)),
      stepLoadTimeoutMs,
      `Step "${stepId}" did not load within ${stepLoadTimeoutMs}ms`,
    );

    if (!content) {
      throw new Error(`Step "${stepId}" returned no content`);
    }

    markInProgress(userId, record);

    return {
      step: {
        ...content,
        id: stepId,
        position: index + 1,
        totalSteps: steps.length,
        completed: record.completedSteps.includes(stepId),
        isLastStep: index === steps.length - 1,
      },
    };
  }

  async function loadSampleProject() {
    const template = await withTimeout(
      Promise.resolve().then(() => sampleProjectLoader()),
      stepLoadTimeoutMs,
      `Sample project did not load within ${stepLoadTimeoutMs}ms`,
    );

    if (!template || !Array.isArray(template.tasks)) {
      throw new Error('Sample project template is invalid');
    }

    return template;
  }

  function getProjects(userId) {
    return (projectsByUser.get(userId) ?? []).map((project) => ({
      ...project,
      tasks: project.tasks.map((task) => ({ ...task })),
    }));
  }

  async function addSampleProject(userId) {
    const existing = getProjects(userId).find((project) => project.isSample);

    if (existing) {
      return existing;
    }

    const template = await loadSampleProject();
    const projectId = `sample-project-${userId}`;
    const project = {
      ...template,
      id: projectId,
      isSample: true,
      ownerId: userId,
      createdAt: new Date().toISOString(),
      tasks: template.tasks.map((task, taskIndex) => ({
        ...task,
        id: `${projectId}-task-${taskIndex + 1}`,
        assignedTo: userId,
      })),
    };

    projectsByUser.set(userId, [...(projectsByUser.get(userId) ?? []), project]);
    return getProjects(userId).find((candidate) => candidate.id === projectId);
  }

  async function completeStep(userId, stepId) {
    if (getStepIndex(stepId) === -1) {
      return { error: 'Step not found' };
    }

    let record = getRecord(userId);
    const skippedStep = getSkippedStep(record, stepId);

    if (skippedStep) {
      return { error: 'Step skipped', pendingStep: skippedStep };
    }

    let sampleProject = null;

    // The final step hands over the sample project; it only counts as done once that succeeds
    if (stepId === SAMPLE_PROJECT_STEP_ID || getStepIndex(stepId) === steps.length - 1) {
      sampleProject = await addSampleProject(userId);
      // Re-read: progress may have changed while the sample project was loading
      record = getRecord(userId);
    }

    const completedSteps = record.completedSteps.includes(stepId)
      ? record.completedSteps
      : [...record.completedSteps, stepId];
    const allDone = steps.every((step) => completedSteps.includes(step.id));

    saveRecord(userId, {
      ...record,
      completedSteps,
      status: allDone ? ONBOARDING_STATUS.COMPLETED : ONBOARDING_STATUS.IN_PROGRESS,
    });

    return { progress: getProgress(userId), sampleProject };
  }

  function exit(userId, confirmed) {
    const record = getRecord(userId);

    if (record.status === ONBOARDING_STATUS.COMPLETED) {
      return { exited: false, confirmationRequired: false, progress: getProgress(userId) };
    }

    if (!confirmed) {
      return { exited: false, confirmationRequired: true, progress: getProgress(userId) };
    }

    // Completed steps are kept so the user can resume later
    saveRecord(userId, { ...record, status: ONBOARDING_STATUS.EXITED });
    return { exited: true, confirmationRequired: false, progress: getProgress(userId) };
  }

  // Reopens the wizard, keeping saved progress so the user resumes where they left off
  function restart(userId) {
    markInProgress(userId, getRecord(userId));
    return getProgress(userId);
  }

  return {
    getProgress,
    loadStep,
    completeStep,
    exit,
    restart,
    getProjects,
    loadSampleProject,
  };
}
