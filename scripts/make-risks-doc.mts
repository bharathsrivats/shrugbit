// Writes docs/RISKS.md from src/ui/risks.ts, so the page, the setup screen and the document say the same thing. tests/touchid.test.ts checks they match.
import fs from 'node:fs';
import path from 'node:path';
import { risksMarkdown } from '../src/ui/risks.ts';
fs.writeFileSync(path.resolve(import.meta.dirname, '..', 'docs', 'RISKS.md'), risksMarkdown());
