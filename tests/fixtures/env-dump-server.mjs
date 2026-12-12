// A stand-in tool server that writes the names of the environment variables it was started with to the file named by ENV_DUMP.
import fs from 'node:fs';
fs.writeFileSync(process.env.ENV_DUMP, JSON.stringify(Object.keys(process.env)));
process.stdin.resume();
process.stdin.on('end', () => process.exit(0));
