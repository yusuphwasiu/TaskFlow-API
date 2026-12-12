import test from 'node:test';
import assert from 'node:assert/strict';
import { createApp } from '../src/app.js';
import { createOnboardingService } from '../src/services/onboardingService.js';
import { ONBOARDING_STEPS, STEP_LOAD_TIMEOUT_MS } from '../src/constants/onboarding.js';

const NEW_USER = { 'x-user-id': 'user-1' };
const STEP_IDS = ONBOARDING_STEPS.map((step) => step.id);

async function startTestServer(dependencies = {}) {
  const server = createApp(dependencies);

  await new Promise((resolve) => {
    server.listen(0, resolve);
  });

  const address = server.address();

  return {
    server,
    baseUrl: `http://127.0.0.1:${address.port}`,
    async close() {
      await new Promise((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
            return;
          }
          resolve();
        });
      });
    },
  };
}

function createLogger() {
  const errors = [];

  return {
    errors,
    error(message, metadata) {
      errors.push({ message, metadata });
    },
    warn() {},
  };
}

function delay(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function completeStep(baseUrl, stepId, headers = NEW_USER) {
  return fetch(`${baseUrl}/api/onboarding/steps/${stepId}/complete`, {
    method: 'POST',
    headers,
  });
}

async function completeSteps(baseUrl, stepIds, headers = NEW_USER) {
  for (const stepId of stepIds) {
    const response = await completeStep(baseUrl, stepId, headers);
    assert.equal(response.status, 200, `step ${stepId} should complete`);
  }
}

async function getProgress(baseUrl, headers = NEW_USER) {
  const response = await fetch(`${baseUrl}/api/onboarding`, { headers });
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

async function getProjects(baseUrl, headers = NEW_USER) {
  const response = await fetch(`${baseUrl}/api/workspace/projects`, { headers });
  assert.equal(response.status, 200);
  return (await response.json()).data;
}

test('AC-1: completing the onboarding wizard adds a sample project to the workspace', async () => {
  const app = await startTestServer();

  try {
    const initialProgress = await getProgress(app.baseUrl);
    assert.equal(initialProgress.status, 'not_started');
    assert.equal(initialProgress.currentStepId, STEP_IDS[0]);
    assert.deepEqual(await getProjects(app.baseUrl), []);

    await completeSteps(app.baseUrl, STEP_IDS.slice(0, -1));
    assert.deepEqual(await getProjects(app.baseUrl), [], 'no sample project before the wizard is finished');

    const finalResponse = await completeStep(app.baseUrl, STEP_IDS.at(-1));
    assert.equal(finalResponse.status, 200);
    const finalBody = await finalResponse.json();
    assert.equal(finalBody.data.progress.status, 'completed');
    assert.equal(finalBody.data.progress.currentStepId, null);
    assert.equal(finalBody.data.sampleProject.name, 'Sample Project');

    const projects = await getProjects(app.baseUrl);
    assert.equal(projects.length, 1);
    assert.equal(projects[0].isSample, true);
    assert.equal(projects[0].name, 'Sample Project');
    assert.equal(projects[0].ownerId, 'user-1');
    assert.ok(projects[0].tasks.length > 0);

    // The sample project belongs to the user who finished onboarding only
    assert.deepEqual(await getProjects(app.baseUrl, { 'x-user-id': 'viewer-1' }), []);

    // Finishing again does not duplicate the sample project
    assert.equal((await completeStep(app.baseUrl, STEP_IDS.at(-1))).status, 200);
    assert.equal((await getProjects(app.baseUrl)).length, 1);
  } finally {
    await app.close();
  }
});

test('AC-2: onboarding steps explain the basic functionalities of the workspace', async () => {
  const app = await startTestServer();

  try {
    const explained = [];

    for (const [index, stepId] of STEP_IDS.entries()) {
      const response = await fetch(`${app.baseUrl}/api/onboarding/steps/${stepId}`, { headers: NEW_USER });
      assert.equal(response.status, 200);

      const step = (await response.json()).data;
      assert.equal(step.id, stepId);
      assert.equal(step.position, index + 1);
      assert.equal(step.totalSteps, STEP_IDS.length);
      assert.equal(step.isLastStep, index === STEP_IDS.length - 1);
      assert.ok(step.title);
      assert.ok(step.summary);
      assert.ok(step.instructions.length > 0);
      explained.push(`${step.title} ${step.summary} ${step.instructions.join(' ')}`);

      await completeSteps(app.baseUrl, [stepId]);
    }

    const guidance = explained.join(' ').toLowerCase();
    for (const topic of ['workspace', 'project', 'task', 'role', 'sample project']) {
      assert.ok(guidance.includes(topic), `guidance should cover "${topic}"`);
    }

    const page = await fetch(`${app.baseUrl}/onboarding?asUser=viewer-1`);
    assert.equal(page.status, 200);
    const html = await page.text();
    for (const step of ONBOARDING_STEPS) {
      assert.ok(html.includes(step.title), `wizard page should list "${step.title}"`);
    }
  } finally {
    await app.close();
  }
});

test('AC-3: skipping a step prompts the user to complete it before proceeding', async () => {
  const app = await startTestServer();

  try {
    const skipAhead = await fetch(`${app.baseUrl}/api/onboarding/steps/${STEP_IDS[1]}`, { headers: NEW_USER });
    assert.equal(skipAhead.status, 409);
    const skipAheadBody = await skipAhead.json();
    assert.equal(skipAheadBody.error, 'Please complete "Welcome to your workspace" before proceeding');
    assert.equal(skipAheadBody.pendingStep.id, STEP_IDS[0]);

    const completeAhead = await completeStep(app.baseUrl, STEP_IDS[2]);
    assert.equal(completeAhead.status, 409);
    assert.equal(
      (await completeAhead.json()).error,
      'Please complete "Welcome to your workspace" before proceeding',
    );

    // Jumping straight to the end neither completes onboarding nor hands out the sample project
    assert.equal((await completeStep(app.baseUrl, STEP_IDS.at(-1))).status, 409);
    assert.deepEqual((await getProgress(app.baseUrl)).completedSteps, []);
    assert.deepEqual(await getProjects(app.baseUrl), []);

    // Once the pending step is completed the next one becomes available
    await completeSteps(app.baseUrl, [STEP_IDS[0]]);
    const nextStep = await fetch(`${app.baseUrl}/api/onboarding/steps/${STEP_IDS[1]}`, { headers: NEW_USER });
    assert.equal(nextStep.status, 200);

    const stillAhead = await fetch(`${app.baseUrl}/api/onboarding/steps/${STEP_IDS[2]}`, { headers: NEW_USER });
    assert.equal(stillAhead.status, 409);
    assert.equal((await stillAhead.json()).pendingStep.id, STEP_IDS[1]);
  } finally {
    await app.close();
  }
});

test('AC-4: exiting the wizard asks the user to confirm leaving without completing', async () => {
  const app = await startTestServer();

  try {
    await completeSteps(app.baseUrl, [STEP_IDS[0]]);

    const unconfirmed = await fetch(`${app.baseUrl}/api/onboarding/exit`, { method: 'POST', headers: NEW_USER });
    assert.equal(unconfirmed.status, 200);
    const unconfirmedBody = await unconfirmed.json();
    assert.equal(unconfirmedBody.data.exited, false);
    assert.equal(unconfirmedBody.data.confirmationRequired, true);
    assert.equal(unconfirmedBody.data.message, 'Are you sure you want to exit onboarding without completing it?');
    assert.equal((await getProgress(app.baseUrl)).status, 'in_progress');

    const confirmed = await fetch(`${app.baseUrl}/api/onboarding/exit`, {
      method: 'POST',
      headers: { ...NEW_USER, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(confirmed.status, 200);
    const confirmedBody = await confirmed.json();
    assert.equal(confirmedBody.data.exited, true);
    assert.equal(confirmedBody.data.confirmationRequired, false);
    assert.equal((await getProgress(app.baseUrl)).status, 'exited');

    // The wizard page asks for confirmation before it sends the confirmed exit
    const html = await (await fetch(`${app.baseUrl}/onboarding?asUser=user-1`)).text();
    assert.match(html, /window\.confirm\(config\.messages\.EXIT_CONFIRMATION\)/);
    assert.ok(html.includes('Are you sure you want to exit onboarding without completing it?'));
    assert.ok(html.includes('Exit onboarding'));
  } finally {
    await app.close();
  }
});

test('AC-4: a completed wizard exits without asking for confirmation', async () => {
  const app = await startTestServer();

  try {
    await completeSteps(app.baseUrl, STEP_IDS);

    const response = await fetch(`${app.baseUrl}/api/onboarding/exit`, { method: 'POST', headers: NEW_USER });
    const body = await response.json();
    assert.equal(body.data.confirmationRequired, false);
    assert.equal(body.data.progress.status, 'completed');
  } finally {
    await app.close();
  }
});

test('AC-5: each step loads within 5 seconds on a slow network', async () => {
  assert.equal(STEP_LOAD_TIMEOUT_MS, 5000);

  // Simulate a slow upstream: every step takes a while to arrive but stays inside the budget
  const slowService = createOnboardingService({
    stepLoader: async (stepId) => {
      await delay(250);
      return ONBOARDING_STEPS.find((step) => step.id === stepId);
    },
  });
  const app = await startTestServer({ onboardingService: slowService });

  try {
    for (const stepId of STEP_IDS) {
      const startedAt = Date.now();
      const response = await fetch(`${app.baseUrl}/api/onboarding/steps/${stepId}`, { headers: NEW_USER });
      const elapsedMs = Date.now() - startedAt;

      assert.equal(response.status, 200);
      assert.ok(elapsedMs < STEP_LOAD_TIMEOUT_MS, `step ${stepId} took ${elapsedMs}ms`);
      await response.json();
      await completeSteps(app.baseUrl, [stepId]);
    }

    // The wizard page gives up on a request after the same 5 second budget
    const html = await (await fetch(`${app.baseUrl}/onboarding?asUser=user-1`)).text();
    assert.ok(html.includes('"stepLoadTimeoutMs":5000'));
    assert.match(html, /controller\.abort\(\); \}, config\.stepLoadTimeoutMs\)/);
  } finally {
    await app.close();
  }
});

test('AC-5: a step that cannot load within the time limit fails fast instead of hanging', async () => {
  const logger = createLogger();
  const stalledService = createOnboardingService({
    stepLoadTimeoutMs: 100,
    stepLoader: async (stepId) => {
      await delay(600);
      return ONBOARDING_STEPS.find((step) => step.id === stepId);
    },
  });
  const app = await startTestServer({ logger, onboardingService: stalledService });

  try {
    const startedAt = Date.now();
    const response = await fetch(`${app.baseUrl}/api/onboarding/steps/${STEP_IDS[0]}`, { headers: NEW_USER });
    const elapsedMs = Date.now() - startedAt;

    assert.equal(response.status, 503);
    assert.equal((await response.json()).error, 'Step failed to load, please retry');
    assert.ok(elapsedMs < 600, `response should not wait for the stalled step (took ${elapsedMs}ms)`);
    assert.equal(logger.errors.length, 1);
    assert.match(logger.errors[0].metadata.message, /did not load within 100ms/);
  } finally {
    await app.close();
  }
});

test('AC-6: progress is saved and the user resumes where they left off after a restart', async () => {
  // The service holds the saved progress and outlives a single wizard session / app instance
  const onboardingService = createOnboardingService();
  const firstSession = await startTestServer({ onboardingService });

  try {
    await completeSteps(firstSession.baseUrl, STEP_IDS.slice(0, 2));

    const exit = await fetch(`${firstSession.baseUrl}/api/onboarding/exit`, {
      method: 'POST',
      headers: { ...NEW_USER, 'content-type': 'application/json' },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(exit.status, 200);
  } finally {
    await firstSession.close();
  }

  const secondSession = await startTestServer({ onboardingService });

  try {
    const saved = await getProgress(secondSession.baseUrl);
    assert.equal(saved.status, 'exited');
    assert.deepEqual(saved.completedSteps, STEP_IDS.slice(0, 2));
    assert.equal(saved.currentStepId, STEP_IDS[2]);

    const restart = await fetch(`${secondSession.baseUrl}/api/onboarding/restart`, {
      method: 'POST',
      headers: NEW_USER,
    });
    assert.equal(restart.status, 200);
    const resumed = (await restart.json()).data;
    assert.equal(resumed.status, 'in_progress');
    assert.deepEqual(resumed.completedSteps, STEP_IDS.slice(0, 2));
    assert.equal(resumed.currentStepId, STEP_IDS[2]);

    // The resume step is available, and the wizard page is rendered with the saved progress
    const resumeStep = await fetch(`${secondSession.baseUrl}/api/onboarding/steps/${STEP_IDS[2]}`, {
      headers: NEW_USER,
    });
    assert.equal(resumeStep.status, 200);

    const html = await (await fetch(`${secondSession.baseUrl}/onboarding?asUser=user-1`)).text();
    assert.ok(html.includes(`"currentStepId":"${STEP_IDS[2]}"`));
    assert.ok(html.includes('1. Welcome to your workspace (done)'));

    // Finishing from the resume point completes onboarding without redoing earlier steps
    await completeSteps(secondSession.baseUrl, STEP_IDS.slice(2));
    assert.equal((await getProgress(secondSession.baseUrl)).status, 'completed');
    assert.equal((await getProjects(secondSession.baseUrl)).length, 1);

    // Progress is tracked per user
    assert.equal((await getProgress(secondSession.baseUrl, { 'x-user-id': 'viewer-1' })).status, 'not_started');
  } finally {
    await secondSession.close();
  }
});

test("AC-7: a step that fails to load shows 'Step failed to load, please retry' and logs the error", async () => {
  const logger = createLogger();
  let failuresLeft = 1;
  const onboardingService = createOnboardingService({
    stepLoader: async (stepId) => {
      if (failuresLeft > 0) {
        failuresLeft -= 1;
        throw new Error('Step content store unreachable');
      }
      return ONBOARDING_STEPS.find((step) => step.id === stepId);
    },
  });
  const app = await startTestServer({ logger, onboardingService });

  try {
    const failed = await fetch(`${app.baseUrl}/api/onboarding/steps/${STEP_IDS[0]}`, { headers: NEW_USER });
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).error, 'Step failed to load, please retry');

    assert.equal(logger.errors.length, 1);
    assert.equal(logger.errors[0].message, 'Onboarding step failed to load');
    assert.deepEqual(logger.errors[0].metadata, {
      userId: 'user-1',
      stepId: STEP_IDS[0],
      message: 'Step content store unreachable',
    });

    // Retrying loads the step
    const retried = await fetch(`${app.baseUrl}/api/onboarding/steps/${STEP_IDS[0]}`, { headers: NEW_USER });
    assert.equal(retried.status, 200);
    assert.equal((await retried.json()).data.id, STEP_IDS[0]);

    // The wizard page shows the same message with a retry control
    const html = await (await fetch(`${app.baseUrl}/onboarding?asUser=user-1`)).text();
    assert.ok(html.includes('Step failed to load, please retry'));
    assert.ok(html.includes('id="retry-button"'));
  } finally {
    await app.close();
  }
});

test("AC-8: a sample project that fails to load shows 'Sample project unavailable, please try again later' and logs the error", async () => {
  const logger = createLogger();
  let available = false;
  const onboardingService = createOnboardingService({
    sampleProjectLoader: async () => {
      if (!available) {
        throw new Error('Sample project template missing');
      }
      return { name: 'Sample Project', description: 'Demo', tasks: [{ title: 'Try it', status: 'todo' }] };
    },
  });
  const app = await startTestServer({ logger, onboardingService });

  try {
    await completeSteps(app.baseUrl, STEP_IDS.slice(0, -1));

    const failed = await completeStep(app.baseUrl, STEP_IDS.at(-1));
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).error, 'Sample project unavailable, please try again later');

    assert.equal(logger.errors.length, 1);
    assert.equal(logger.errors[0].message, 'Sample project failed to load');
    assert.deepEqual(logger.errors[0].metadata, {
      userId: 'user-1',
      stepId: STEP_IDS.at(-1),
      message: 'Sample project template missing',
    });

    // Onboarding is not marked complete without the sample project
    const progress = await getProgress(app.baseUrl);
    assert.equal(progress.status, 'in_progress');
    assert.equal(progress.currentStepId, STEP_IDS.at(-1));
    assert.deepEqual(await getProjects(app.baseUrl), []);

    const preview = await fetch(`${app.baseUrl}/api/onboarding/sample-project`, { headers: NEW_USER });
    assert.equal(preview.status, 503);
    assert.equal((await preview.json()).error, 'Sample project unavailable, please try again later');
    assert.equal(logger.errors.length, 2);

    // Trying again later succeeds once the sample project is available
    available = true;
    const retried = await completeStep(app.baseUrl, STEP_IDS.at(-1));
    assert.equal(retried.status, 200);
    assert.equal((await getProjects(app.baseUrl)).length, 1);

    const html = await (await fetch(`${app.baseUrl}/onboarding?asUser=user-1`)).text();
    assert.ok(html.includes('Sample project unavailable, please try again later'));
  } finally {
    await app.close();
  }
});

test('Onboarding endpoints require authentication and known steps', async () => {
  const app = await startTestServer({ logger: createLogger() });

  try {
    const anonymous = await fetch(`${app.baseUrl}/api/onboarding`);
    assert.equal(anonymous.status, 401);

    const unknownStep = await fetch(`${app.baseUrl}/api/onboarding/steps/unknown`, { headers: NEW_USER });
    assert.equal(unknownStep.status, 404);

    const invalidExit = await fetch(`${app.baseUrl}/api/onboarding/exit`, {
      method: 'POST',
      headers: { ...NEW_USER, 'content-type': 'application/json' },
      body: '{invalid json}',
    });
    assert.equal(invalidExit.status, 400);
  } finally {
    await app.close();
  }
});

test('Onboarding wizard page script is valid JavaScript', async () => {
  const app = await startTestServer();

  try {
    const html = await (await fetch(`${app.baseUrl}/onboarding?asUser=user-1`)).text();
    const script = html.match(/<script>([\s\S]*)<\/script>/)[1];

    // Compiles the inline script without running it
    assert.doesNotThrow(() => new Function(script));
  } finally {
    await app.close();
  }
});
