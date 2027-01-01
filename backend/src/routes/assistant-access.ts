/**
 * What the person lets an AI assistant do.
 *   GET   /assistant-access            {access}: `off` until turned on, `read` (look only) or `change`
 *   PATCH /assistant-access   {access} -> 200, the same reply
 * Both also keep the sign-in email, so an assistant can be told which account it is connected to.
 */
import { rememberEmail } from '../account';
import type { ApiDeps } from '../api';
import { isAssistantAccess, readAssistantAccess, saveAssistantAccess } from '../assistant-access';
import { HttpError, patchBody, route, type Route } from '../router';

export function assistantAccessRoutes({ db }: ApiDeps): Route[] {
  return [
    route('GET', '/assistant-access', async ({ sub, email }) => {
      await rememberEmail(db(), sub, email);
      return { status: 200, body: { access: await readAssistantAccess(db(), sub) } };
    }),

    route('PATCH', '/assistant-access', async ({ sub, email, body }) => {
      const { access } = patchBody(body) as { access?: unknown };
      if (!isAssistantAccess(access)) throw new HttpError(400, 'validation', { field: 'access', message: 'Choose off, read or change.' });
      await saveAssistantAccess(db(), sub, access);
      await rememberEmail(db(), sub, email);
      return { status: 200, body: { access } };
    }),
  ];
}
