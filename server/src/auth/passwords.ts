import { hash, verify } from '@node-rs/argon2';

// Argon2id with the memory and time settings OWASP recommends. It is slow on
// purpose, so a stolen database cannot be guessed through quickly.
const OPTIONS = { memoryCost: 19_456, timeCost: 2, parallelism: 1 };

export const hashPassword = (password: string): Promise<string> => hash(password, OPTIONS);

const DUMMY = hashPassword('nobody has this password');

/**
 * When the email is unknown we still do the same slow work, so the response
 * time does not reveal which emails have accounts.
 */
export async function checkPassword(storedHash: string | null, password: string): Promise<boolean> {
  const ok = await verify(storedHash ?? (await DUMMY), password);
  return ok && storedHash !== null;
}
