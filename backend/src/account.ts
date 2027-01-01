/** Which account is which, for a person to recognise. Only the web API writes it, from the sign-in token. */
import { accountKey, type Db } from './db';

export async function readEmail(db: Db, sub: string): Promise<string | undefined> {
  const { pk, sk } = accountKey(sub);
  const email = (await db.getItem(pk, sk))?.['email'];
  return typeof email === 'string' ? email : undefined;
}

export async function rememberEmail(db: Db, sub: string, email: string | undefined): Promise<void> {
  if (email === undefined) return;
  if ((await readEmail(db, sub)) !== email) await db.putItem({ ...accountKey(sub), email });
}
