import { ONBOARDING_MESSAGES, STEP_LOAD_TIMEOUT_MS } from '../constants/onboarding.js';
import { parseJsonBody, sendHtml, sendJson } from '../http.js';
import { authorizeRequest } from '../middleware/authorize.js';
import {
  sendBadRequest,
  sendConflict,
  sendNotFound,
  sendServiceUnavailable,
} from '../middleware/errorHandler.js';
import { renderOnboardingPage } from '../ui/onboardingPage.js';

function sendStepSkipped(response, pendingStep) {
  sendConflict(response, `Please complete "${pendingStep.title}" before proceeding`, {
    pendingStep,
  });
}

function sendStepLoadFailed(response, logger, error, metadata) {
  logger.error?.('Onboarding step failed to load', { ...metadata, message: error?.message });
  // Already logged above with full context; avoid a duplicate entry from the error handler
  response.__suppressErrorLog = true;
  sendServiceUnavailable(response, ONBOARDING_MESSAGES.STEP_LOAD_FAILED);
}

function sendSampleProjectUnavailable(response, logger, error, metadata) {
  logger.error?.('Sample project failed to load', { ...metadata, message: error?.message });
  response.__suppressErrorLog = true;
  sendServiceUnavailable(response, ONBOARDING_MESSAGES.SAMPLE_PROJECT_UNAVAILABLE);
}

/**
 * Handles the onboarding wizard routes.
 * Returns true when the request was handled, false when it is not an onboarding route.
 */
export async function handleOnboardingRequest(request, response, url, context) {
  const { roleService, logger, onboardingService } = context;

  if (request.method === 'GET' && url.pathname === '/onboarding') {
    const actingUserId = url.searchParams.get('asUser') ?? request.headers['x-user-id'];
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
      actingUserId,
    });

    if (!user) {
      return true;
    }

    sendHtml(
      response,
      200,
      renderOnboardingPage(onboardingService.getProgress(user.id), user.id, {
        stepLoadTimeoutMs: STEP_LOAD_TIMEOUT_MS,
      }),
    );
    return true;
  }

  const stepMatch = url.pathname.match(/^\/api\/onboarding\/steps\/([^/]+)$/);
  const stepCompleteMatch = url.pathname.match(/^\/api\/onboarding\/steps\/([^/]+)\/complete$/);
  const isOnboardingRoute =
    url.pathname === '/api/onboarding' ||
    url.pathname === '/api/onboarding/exit' ||
    url.pathname === '/api/onboarding/restart' ||
    url.pathname === '/api/onboarding/sample-project' ||
    url.pathname === '/api/workspace/projects' ||
    Boolean(stepMatch) ||
    Boolean(stepCompleteMatch);

  if (!isOnboardingRoute) {
    return false;
  }

  if (request.method === 'GET' && url.pathname === '/api/onboarding') {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    sendJson(response, 200, { data: onboardingService.getProgress(user.id) });
    return true;
  }

  if (request.method === 'GET' && stepMatch) {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    const stepId = decodeURIComponent(stepMatch[1]);
    let result;

    try {
      result = await onboardingService.loadStep(user.id, stepId);
    } catch (error) {
      sendStepLoadFailed(response, logger, error, { userId: user.id, stepId });
      return true;
    }

    if (result.pendingStep) {
      sendStepSkipped(response, result.pendingStep);
      return true;
    }

    if (result.error) {
      sendNotFound(response, 'Step not found');
      return true;
    }

    sendJson(response, 200, { data: result.step });
    return true;
  }

  if (request.method === 'POST' && stepCompleteMatch) {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    const stepId = decodeURIComponent(stepCompleteMatch[1]);
    let result;

    try {
      result = await onboardingService.completeStep(user.id, stepId);
    } catch (error) {
      // Only the final step loads anything while completing: the sample project
      sendSampleProjectUnavailable(response, logger, error, { userId: user.id, stepId });
      return true;
    }

    if (result.pendingStep) {
      sendStepSkipped(response, result.pendingStep);
      return true;
    }

    if (result.error) {
      sendNotFound(response, 'Step not found');
      return true;
    }

    sendJson(response, 200, {
      data: { progress: result.progress, sampleProject: result.sampleProject },
    });
    return true;
  }

  if (request.method === 'POST' && url.pathname === '/api/onboarding/exit') {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    let payload;

    try {
      payload = await parseJsonBody(request);
    } catch {
      sendBadRequest(response, 'Invalid JSON body');
      return true;
    }

    const result = onboardingService.exit(user.id, payload?.confirm === true);

    sendJson(response, 200, {
      data: {
        exited: result.exited,
        confirmationRequired: result.confirmationRequired,
        message: result.confirmationRequired ? ONBOARDING_MESSAGES.EXIT_CONFIRMATION : null,
        progress: result.progress,
      },
    });
    return true;
  }

  if (request.method === 'POST' && url.pathname === '/api/onboarding/restart') {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    sendJson(response, 200, { data: onboardingService.restart(user.id) });
    return true;
  }

  if (request.method === 'GET' && url.pathname === '/api/onboarding/sample-project') {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    try {
      sendJson(response, 200, { data: await onboardingService.loadSampleProject() });
    } catch (error) {
      sendSampleProjectUnavailable(response, logger, error, { userId: user.id });
    }
    return true;
  }

  if (request.method === 'GET' && url.pathname === '/api/workspace/projects') {
    const user = await authorizeRequest(request, response, {
      permission: 'profile:read',
      roleService,
      logger,
    });

    if (!user) {
      return true;
    }

    sendJson(response, 200, { data: onboardingService.getProjects(user.id) });
    return true;
  }

  return false;
}
