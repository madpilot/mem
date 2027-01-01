/** Scopes an OAuth client can be granted on the mem API. */
export enum Scope {
  TasksRead = 'tasks:read',
  TasksWrite = 'tasks:write',
  CategoriesWrite = 'categories:write',
}

// `account:admin` is deliberately missing: only the web app's own session carries it, never an
// OAuth client.
export const API_SCOPES: Array<Scope> = [Scope.TasksRead, Scope.TasksWrite, Scope.CategoriesWrite];

export const SCOPE_DESCRIPTIONS: Record<Scope, string> = {
  [Scope.TasksRead]: 'Read your tasks, categories, places and focus profiles',
  [Scope.TasksWrite]: 'Create, change, complete and delete tasks, alarms and places',
  [Scope.CategoriesWrite]: 'Create, rename, move and delete categories and focus profiles',
};

/**
 * Scopes an MCP client can be granted. Its tools don't touch categories, so it can't be given the
 * scope for them, however it asks.
 */
export const MCP_SCOPES: Array<Scope> = [Scope.TasksRead, Scope.TasksWrite];

const API_SCOPE_SET = new Set<string>(API_SCOPES);

export const isApiScope = (scope: string): scope is Scope => API_SCOPE_SET.has(scope);
