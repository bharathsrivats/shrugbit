/**
 * Reading what the person types, as bytes, so a Hetzner token can be cleared afterwards: from the keyboard (nothing shown for a secret)
 * or from a pipe, one line per question. The token never goes through a command line argument or an environment variable.
 */
export interface Input {
  /** A line that is not shown as it is typed. The caller owns the bytes and zeroes them. */
  secret(prompt: string): Promise<Buffer>;
  line(prompt: string): Promise<string>;
}

export function terminalInput(stdin: NodeJS.ReadStream = process.stdin, stdout: NodeJS.WriteStream = process.stdout): Input {
  const tty = !!stdin.isTTY;
  const queue: Buffer[] = [];
  const waiting: Array<(b: Buffer | Error) => void> = [];
  let pending = Buffer.alloc(0);
  let ended = false;
  let listening = false;
  const flush = () => { while (waiting.length && (queue.length || ended)) waiting.shift()!(queue.shift() ?? Buffer.alloc(0)); };
  const listen = () => {
    if (listening) return;
    listening = true;
    stdin.on('data', (c: Buffer | string) => {
      const chunk = typeof c === 'string' ? Buffer.from(c) : c;
      const joined = Buffer.concat([pending, chunk]); chunk.fill(0); pending.fill(0);
      let start = 0; let i: number;
      while ((i = joined.indexOf(0x0a, start)) >= 0) {
        let end = i; if (end > start && joined[end - 1] === 0x0d) end--;
        queue.push(Buffer.from(joined.subarray(start, end))); start = i + 1;
      }
      pending = Buffer.from(joined.subarray(start)); joined.fill(0);
      flush();
    });
    stdin.on('end', () => { if (pending.length) queue.push(pending); pending = Buffer.alloc(0); ended = true; flush(); });
  };
  const fromPipe = (prompt: string): Promise<Buffer> => { listen(); stdout.write(`${prompt}\n`); return new Promise(res => { waiting.push(b => res(b as Buffer)); flush(); }); };
  const fromKeys = (prompt: string, echo: boolean): Promise<Buffer> => new Promise((resolve, reject) => {
    stdout.write(prompt);
    stdin.setRawMode(true); stdin.resume();
    const bytes: number[] = [];
    const done = (fn: () => void) => { stdin.setRawMode(false); stdin.pause(); stdin.off('data', onData); stdout.write('\n'); fn(); };
    const onData = (chunk: Buffer | string) => {
      const b = typeof chunk === 'string' ? Buffer.from(chunk) : chunk;
      for (const c of b) {
        if (c === 0x0d || c === 0x0a) { b.fill(0); return done(() => resolve(Buffer.from(bytes.splice(0)))); }
        if (c === 0x03) { b.fill(0); bytes.fill(0); return done(() => reject(new Error('Cancelled. Nothing changed.'))); }
        if (c === 0x7f || c === 0x08) { bytes.pop(); continue; }
        bytes.push(c); if (echo) stdout.write(Buffer.from([c]));
      }
      b.fill(0);
    };
    stdin.on('data', onData);
  });
  const read = (prompt: string, echo: boolean) => (tty ? fromKeys(prompt, echo) : fromPipe(prompt));
  return {
    secret: prompt => read(prompt, false),
    async line(prompt) { const b = await read(prompt, true); const s = b.toString('utf8'); b.fill(0); return s; },
  };
}
