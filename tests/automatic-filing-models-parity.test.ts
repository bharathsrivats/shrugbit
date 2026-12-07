// The models the switch checks before it turns on and the models `models install automatic-filing` downloads are one list
// They are written in two places, so a guard fails if they ever differ.
import { describe, it, expect } from 'vitest';
import { automaticFilingModels } from '../src/sentinel/automatic-filing.js';
import { AUTOMATIC_FILING_MODELS } from '../src/understand/models.js';

describe('automatic filing: installer covers the switch', () => {
  it('the installer downloads every model the switch needs before it turns on', () => {
    for (const m of automaticFilingModels()) expect(AUTOMATIC_FILING_MODELS).toContain(m);
  });
});
