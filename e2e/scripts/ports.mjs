// The one place for the local stack's ports and names, shared by stack.mjs and playwright.config.ts. Each can be
// changed with an environment variable when another project holds the port.
const port = (name, fallback) => Number(process.env[name] ?? fallback);

export const ports = {
  localstack: port('SURFTRACKER_LOCALSTACK_PORT', 4587),
  backend: port('SURFTRACKER_BACKEND_PORT', 3020),
  frontend: port('SURFTRACKER_FRONTEND_PORT', 4220),
};
export const container = 'surftracker-e2e-localstack';
export const table = 'surftracker-e2e-data';
