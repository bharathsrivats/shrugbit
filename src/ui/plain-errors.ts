/**
 * Raw messages from the local model, the index or the operating system, said in plain words before a page shows them
 * (persona walk 2026-11-18, wave C, P2-12: the person read "embedding failed (500)", "the local model failed (500)" and
 * "file is not a database"). The words are for the person; the raw message is still written to the log by the server.
 * A message this does not recognise is returned as it is. The words are true on a Mac and on a server alike: they are also used for
 * an API's error, outside any page drawing, so they name no place (referee on 605e297).
 */
const RULES: Array<[RegExp, (m: RegExpMatchArray) => string]> = [
  [/embedding failed \((\d{3})\)/, m => `The local AI could not read the text (it answered with error ${m[1]}). Check that Ollama is running and has its models, then try again.`],
  [/the local model failed \((\d{3})\)/, m => `The local AI could not answer (it answered with error ${m[1]}). Check that Ollama is running, then try again.`],
  [/embedding returned the wrong number of vectors/, () => 'The local AI gave an answer Shrugbit could not use. Try again; if it keeps happening, restart Ollama.'],
  [/file is not a database|database disk image is malformed/, () => 'A Shrugbit data file could not be read, so this could not be done; it may be damaged.'],
];

export function inPlainWords(message: string): string {
  for (const [re, say] of RULES) {
    const m = message.match(re);
    if (m) return say(m);
  }
  return message;
}
