import { ONBOARDING_MESSAGES, STEP_LOAD_TIMEOUT_MS } from '../constants/onboarding.js';

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

// Serialises data for use inside an inline <script> without allowing it to close the tag
function toScriptJson(value) {
  return JSON.stringify(value).replaceAll('<', '\\u003c');
}

export function renderOnboardingPage(progress, actingUserId, options = {}) {
  const stepLoadTimeoutMs = options.stepLoadTimeoutMs ?? STEP_LOAD_TIMEOUT_MS;

  const stepItems = progress.steps
    .map(
      (step) => `
          <li>
            <button type="button" class="step-link" data-step-id="${escapeHtml(step.id)}">
              ${escapeHtml(step.position)}. ${escapeHtml(step.title)}${step.completed ? ' (done)' : ''}
            </button>
          </li>`,
    )
    .join('');

  const config = {
    userId: actingUserId,
    stepLoadTimeoutMs,
    messages: ONBOARDING_MESSAGES,
    progress,
  };

  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>TaskFlow Onboarding</title>
    <style>
      body { font-family: Arial, sans-serif; margin: 2rem; background: #f8fafc; color: #0f172a; }
      .card { background: white; border-radius: 12px; padding: 1.5rem; box-shadow: 0 10px 25px rgba(15, 23, 42, 0.08); }
      .layout { display: flex; gap: 2rem; margin-top: 1rem; }
      .steps { list-style: none; padding: 0; margin: 0; min-width: 16rem; }
      .steps li { margin-bottom: 0.5rem; }
      .step-link { width: 100%; text-align: left; background: #f1f5f9; color: #0f172a; }
      .step-link.current { border-color: #2563eb; font-weight: bold; }
      .panel { flex: 1; }
      button { padding: 0.5rem 0.75rem; border-radius: 8px; border: 1px solid #cbd5e1; background: #2563eb; color: white; cursor: pointer; }
      button.secondary { background: white; color: #0f172a; }
      .actions { display: flex; gap: 0.5rem; margin-top: 1rem; }
      .hint { color: #475569; margin-top: 0.5rem; }
      .notice { margin-top: 1rem; padding: 0.75rem; border-radius: 8px; background: #fef3c7; }
      .error { margin-top: 1rem; padding: 0.75rem; border-radius: 8px; background: #fee2e2; }
      [hidden] { display: none !important; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>Welcome to TaskFlow</h1>
      <p class="hint">Authenticated as <strong>${escapeHtml(actingUserId)}</strong>. Complete each step in order; your progress is saved as you go.</p>
      <p class="hint" id="progress-summary"></p>
      <div class="layout">
        <ol class="steps" id="step-list">${stepItems}
        </ol>
        <div class="panel">
          <div id="step-panel" aria-live="polite"></div>
          <div class="notice" id="notice" role="alert" hidden></div>
          <div class="error" id="error" role="alert" hidden>
            <span id="error-message"></span>
            <button type="button" class="secondary" id="retry-button">Retry</button>
          </div>
          <div class="actions" id="actions" hidden>
            <button type="button" id="next-button">Complete step and continue</button>
            <button type="button" class="secondary" id="skip-button">Skip this step</button>
            <button type="button" class="secondary" id="exit-button">Exit onboarding</button>
          </div>
          <div class="actions" id="resume-actions" hidden>
            <button type="button" id="resume-button">Resume onboarding</button>
          </div>
        </div>
      </div>
    </div>
    <script>
      var config = ${toScriptJson(config)};
      var state = { progress: config.progress, viewingStepId: null, retry: null };

      function byId(id) {
        return document.getElementById(id);
      }

      function createElement(tag, text) {
        var element = document.createElement(tag);
        if (text !== undefined) {
          element.textContent = text;
        }
        return element;
      }

      // Every request is abandoned after the step load budget so a slow network never leaves the user waiting
      async function api(path, options) {
        var controller = new AbortController();
        var timer = setTimeout(function () { controller.abort(); }, config.stepLoadTimeoutMs);
        var settings = options || {};

        try {
          var response = await fetch(path, {
            method: settings.method || 'GET',
            headers: { 'x-user-id': config.userId, 'content-type': 'application/json' },
            body: settings.body ? JSON.stringify(settings.body) : undefined,
            signal: controller.signal,
          });
          var body = await response.json();
          return { ok: response.ok, status: response.status, body: body };
        } finally {
          clearTimeout(timer);
        }
      }

      function isInProgress() {
        return state.progress.status === 'in_progress';
      }

      function clearMessages() {
        byId('notice').hidden = true;
        byId('error').hidden = true;
        state.retry = null;
      }

      function showNotice(message) {
        byId('notice').textContent = message;
        byId('notice').hidden = false;
      }

      function showError(message, retry, error) {
        if (error) {
          console.error(message, error);
        }
        byId('error-message').textContent = message;
        byId('error').hidden = false;
        byId('retry-button').hidden = !retry;
        state.retry = retry || null;
      }

      function renderProgress() {
        var done = state.progress.completedSteps.length;
        byId('progress-summary').textContent =
          done + ' of ' + state.progress.totalSteps + ' steps completed';

        document.querySelectorAll('.step-link').forEach(function (link) {
          var stepId = link.getAttribute('data-step-id');
          var step = state.progress.steps.find(function (candidate) { return candidate.id === stepId; });
          link.textContent = step.position + '. ' + step.title + (step.completed ? ' (done)' : '');
          link.classList.toggle('current', stepId === state.viewingStepId);
        });
      }

      function setWizardActions(visible) {
        byId('actions').hidden = !visible;
      }

      function renderStep(step) {
        var panel = byId('step-panel');
        panel.replaceChildren();
        panel.appendChild(createElement('p', 'Step ' + step.position + ' of ' + step.totalSteps));
        panel.appendChild(createElement('h2', step.title));
        panel.appendChild(createElement('p', step.summary));

        var list = createElement('ul');
        (step.instructions || []).forEach(function (instruction) {
          list.appendChild(createElement('li', instruction));
        });
        panel.appendChild(list);

        if (step.tryIt) {
          var path = step.tryIt.path.replace('{userId}', encodeURIComponent(config.userId));
          panel.appendChild(createElement('p', 'Try it: ' + step.tryIt.label + ' (' + step.tryIt.method + ' ' + path + ')'));
        }

        byId('next-button').textContent = step.isLastStep
          ? 'Finish and open the sample project'
          : 'Complete step and continue';
        byId('skip-button').hidden = step.isLastStep;
      }

      async function showStep(stepId) {
        clearMessages();

        var result;
        try {
          result = await api('/api/onboarding/steps/' + encodeURIComponent(stepId));
        } catch (error) {
          showError(config.messages.STEP_LOAD_FAILED, function () { showStep(stepId); }, error);
          return;
        }

        // Skipped ahead: the server names the step that has to be completed first
        if (result.status === 409) {
          showNotice(result.body.error);
          return;
        }

        if (!result.ok) {
          showError(
            result.body.error || config.messages.STEP_LOAD_FAILED,
            function () { showStep(stepId); },
            result.body,
          );
          return;
        }

        state.viewingStepId = stepId;
        if (state.progress.status !== 'completed') {
          state.progress.status = 'in_progress';
        }
        byId('resume-actions').hidden = true;
        setWizardActions(true);
        renderStep(result.body.data);
        renderProgress();
      }

      function renderSampleProject(project) {
        var panel = byId('step-panel');
        panel.replaceChildren();
        panel.appendChild(createElement('h2', 'You are all set'));
        panel.appendChild(createElement('p', 'Onboarding is complete. This sample project is now in your workspace:'));
        panel.appendChild(createElement('h3', project.name));
        panel.appendChild(createElement('p', project.description));

        var list = createElement('ul');
        project.tasks.forEach(function (task) {
          list.appendChild(createElement('li', task.title + ' (' + task.status + ')'));
        });
        panel.appendChild(list);
      }

      async function showCompleted() {
        clearMessages();
        state.viewingStepId = null;
        setWizardActions(false);
        byId('resume-actions').hidden = true;
        renderProgress();

        var result;
        try {
          result = await api('/api/workspace/projects');
        } catch (error) {
          showError(config.messages.SAMPLE_PROJECT_UNAVAILABLE, showCompleted, error);
          return;
        }

        var sampleProject = result.ok
          ? result.body.data.find(function (project) { return project.isSample; })
          : null;

        if (!sampleProject) {
          showError(config.messages.SAMPLE_PROJECT_UNAVAILABLE, showCompleted, result.body);
          return;
        }

        renderSampleProject(sampleProject);
      }

      async function completeCurrentStep() {
        clearMessages();

        var result;
        try {
          result = await api('/api/onboarding/steps/' + encodeURIComponent(state.viewingStepId) + '/complete', {
            method: 'POST',
          });
        } catch (error) {
          // Completing the last step is what loads the sample project
          var isLastStep = state.progress.steps[state.progress.steps.length - 1].id === state.viewingStepId;
          showError(
            isLastStep ? config.messages.SAMPLE_PROJECT_UNAVAILABLE : config.messages.STEP_LOAD_FAILED,
            completeCurrentStep,
            error,
          );
          return;
        }

        if (result.status === 409) {
          showNotice(result.body.error);
          return;
        }

        if (!result.ok) {
          showError(result.body.error || config.messages.STEP_LOAD_FAILED, completeCurrentStep, result.body);
          return;
        }

        state.progress = result.body.data.progress;

        if (state.progress.status === 'completed') {
          await showCompleted();
          return;
        }

        await showStep(state.progress.currentStepId);
      }

      // Skipping asks for the following step without completing this one; the server refuses and prompts
      async function skipCurrentStep() {
        var index = state.progress.steps.findIndex(function (step) { return step.id === state.viewingStepId; });
        var nextStep = state.progress.steps[index + 1];

        if (nextStep) {
          await showStep(nextStep.id);
        }
      }

      function showExited() {
        state.viewingStepId = null;
        setWizardActions(false);
        byId('resume-actions').hidden = false;
        byId('step-panel').replaceChildren(
          createElement('h2', 'Onboarding paused'),
          createElement('p', 'Your progress is saved. Resume whenever you are ready.'),
        );
        renderProgress();
      }

      async function exitOnboarding() {
        if (!window.confirm(config.messages.EXIT_CONFIRMATION)) {
          return;
        }

        clearMessages();

        try {
          var result = await api('/api/onboarding/exit', { method: 'POST', body: { confirm: true } });
          if (!result.ok) {
            showError(result.body.error, exitOnboarding, result.body);
            return;
          }
          state.progress = result.body.data.progress;
          showExited();
        } catch (error) {
          showError(config.messages.STEP_LOAD_FAILED, exitOnboarding, error);
        }
      }

      async function resumeOnboarding() {
        clearMessages();

        try {
          var result = await api('/api/onboarding/restart', { method: 'POST' });
          if (!result.ok) {
            showError(result.body.error, resumeOnboarding, result.body);
            return;
          }
          state.progress = result.body.data;
          await showStep(state.progress.currentStepId);
        } catch (error) {
          showError(config.messages.STEP_LOAD_FAILED, resumeOnboarding, error);
        }
      }

      byId('next-button').addEventListener('click', completeCurrentStep);
      byId('skip-button').addEventListener('click', skipCurrentStep);
      byId('exit-button').addEventListener('click', exitOnboarding);
      byId('resume-button').addEventListener('click', resumeOnboarding);
      byId('retry-button').addEventListener('click', function () {
        if (state.retry) {
          state.retry();
        }
      });
      document.querySelectorAll('.step-link').forEach(function (link) {
        link.addEventListener('click', function () {
          showStep(link.getAttribute('data-step-id'));
        });
      });

      // Leaving the page mid-wizard also asks the user to confirm
      window.addEventListener('beforeunload', function (event) {
        if (isInProgress()) {
          event.preventDefault();
          event.returnValue = config.messages.EXIT_CONFIRMATION;
        }
      });

      if (state.progress.status === 'completed') {
        showCompleted();
      } else if (state.progress.status === 'exited') {
        showExited();
      } else {
        showStep(state.progress.currentStepId);
      }
    </script>
  </body>
</html>`;
}
