export const ONBOARDING_STATUS = {
  NOT_STARTED: 'not_started',
  IN_PROGRESS: 'in_progress',
  EXITED: 'exited',
  COMPLETED: 'completed',
};

// Every step must be delivered to the user within this budget, even on a slow network
export const STEP_LOAD_TIMEOUT_MS = 5000;

export const ONBOARDING_MESSAGES = {
  STEP_LOAD_FAILED: 'Step failed to load, please retry',
  SAMPLE_PROJECT_UNAVAILABLE: 'Sample project unavailable, please try again later',
  EXIT_CONFIRMATION: 'Are you sure you want to exit onboarding without completing it?',
};

export const SAMPLE_PROJECT_STEP_ID = 'sample-project';

// Steps are ordered: each one must be completed before the next becomes available
export const ONBOARDING_STEPS = [
  {
    id: 'welcome',
    title: 'Welcome to your workspace',
    summary: 'Your workspace is the home for everything your team is working on.',
    instructions: [
      'A workspace groups your projects, tasks and teammates in one place.',
      'This wizard walks you through the basics in a few short steps.',
      'Your progress is saved after every step, so you can leave and pick up where you left off.',
    ],
    tryIt: null,
  },
  {
    id: 'projects',
    title: 'Organise work into projects',
    summary: 'Projects collect related tasks so a piece of work can be tracked from start to finish.',
    instructions: [
      'Each project belongs to your workspace and holds its own list of tasks.',
      'Open a project to see what is planned, in progress and done.',
      'At the end of this wizard a sample project is added to your workspace for you to explore.',
    ],
    tryIt: { label: 'List the projects in your workspace', method: 'GET', path: '/api/workspace/projects' },
  },
  {
    id: 'tasks',
    title: 'Create and manage tasks',
    summary: 'Tasks are the individual pieces of work inside a project.',
    instructions: [
      'Create a task by giving it a title; it is assigned to you by default.',
      'You see the tasks assigned to you and the tasks visible to your role.',
      'Delete a task assigned to you once it is no longer needed; you are asked to confirm first.',
    ],
    tryIt: { label: 'List your tasks', method: 'GET', path: '/api/tasks' },
  },
  {
    id: 'roles',
    title: 'Understand roles and permissions',
    summary: 'Your role decides what you can see and change in the workspace.',
    instructions: [
      'Admins manage the workspace, including the roles of other users.',
      'Users can read and write tasks; viewers can read tasks only.',
      'Ask a workspace admin if you need a different role.',
    ],
    tryIt: { label: 'Check your own role', method: 'GET', path: '/api/users/{userId}/role' },
  },
  {
    id: SAMPLE_PROJECT_STEP_ID,
    title: 'Explore the sample project',
    summary: 'Finish the wizard to add a ready-made sample project to your workspace.',
    instructions: [
      'The sample project contains a handful of example tasks that mirror what you just learned.',
      'Use it to practise freely; nothing in it affects your real work.',
      'Complete this step to finish onboarding and open the sample project.',
    ],
    tryIt: { label: 'Preview the sample project', method: 'GET', path: '/api/onboarding/sample-project' },
  },
];

export const SAMPLE_PROJECT_TEMPLATE = {
  name: 'Sample Project',
  description: 'A ready-made project to help you get familiar with your workspace.',
  isSample: true,
  tasks: [
    { title: 'Take a look around your workspace', status: 'done' },
    { title: 'Create your first task', status: 'todo' },
    { title: 'Delete a task you no longer need', status: 'todo' },
    { title: 'Check which role you have been given', status: 'todo' },
  ],
};
