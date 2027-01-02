import type { AssistantAccess } from '../core/api/api-client';

/** What each assistant access setting is called, on the AI assistants page and on its button in Settings. */
export const ACCESS_LABELS: Record<AssistantAccess, string> = { off: 'Off', read: 'Read only', change: 'Read and change' };
