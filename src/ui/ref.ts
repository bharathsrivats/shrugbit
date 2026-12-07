/**
 * Links to a note in your browser use a keyed code, never the note's id: ids are made from titles ("note-my-ssn-is-..."),
 * and a browser keeps every address it visits in its history, which it may sync to its maker's cloud. The key is random,
 * lives in the vault and is sealed with it (vault-secret.ts), so a code in a history file says nothing and cannot be
 * checked against a guess.
 */
import { vaultCode } from '../secure/vault-secret.js';

/** The code that stands for a note in a link. */
export const noteRef = (id: string, root?: string): string => vaultCode(root, 'note-link', id).slice(0, 24);
