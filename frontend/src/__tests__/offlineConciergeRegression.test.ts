import { describe, expect, it } from 'vitest';
import { detectOfflineLanguage, evaluateOfflineConcierge } from '../utils/offlineConcierge';

describe('offlineConcierge language detection & provenance checks', () => {
  it('does not misclassify English phrases containing par/ya/char/na/pe/se as hinglish', () => {
    expect(detectOfflineLanguage('Is it on par with international rafting?')).toBe('english');
    expect(detectOfflineLanguage('Are ya open on Saturday?')).toBe('english');
    expect(detectOfflineLanguage('See ya!')).toBe('english');
  });

  it('communicates synthetic demo data and real-world research provenance accurately', () => {
    const res = evaluateOfflineConcierge('Is your data real or simulated?');
    expect(res.toolsUsed).toContain('data_provenance');
    expect(res.reply).toContain('synthetic per hackathon rules');
    expect(res.reply).toContain('operator interviews and market research');
  });
});
