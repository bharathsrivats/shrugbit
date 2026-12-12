// A test file that sets process.env must put it back. When the suite runs in one process (the release gate), a setting left behind
// reaches every file that runs after it. `keepEnv` remembers the named variables now; the function it returns puts each one back
// exactly as it was (deleting those that were not set).
export function keepEnv(names: string[]): () => void {
  const saved = names.map(n => [n, process.env[n]] as const);
  return () => { for (const [n, v] of saved) { if (v === undefined) delete process.env[n]; else process.env[n] = v; } };
}

// The variables startWalkthrough (src/demo/walkthrough.ts) sets on the process it runs in.
export const WALKTHROUGH_ENV = ['SHRUGBIT_HOME', 'SHRUGBIT_PRACTICE', 'SHRUGBIT_DEMAND_BOARD', 'SHRUGBIT_DEMO_CHECKOUTS', 'SHRUGBIT_SHOP_URL', 'SHRUGBIT_APP_CONFIGS'];
