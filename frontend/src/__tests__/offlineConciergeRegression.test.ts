import { describe, expect, it } from 'vitest';
import { detectOfflineLanguage } from '../utils/offlineConcierge';

describe('offlineConcierge language detection boundary checks', () => {
  it('does not misclassify English phrases containing par/ya/char/na/pe/se as hinglish', () => {
    expect(detectOfflineLanguage('Is it on par with international rafting?')).toBe('english');
    expect(detectOfflineLanguage('Are ya open on Saturday?')).toBe('english');
    expect(detectOfflineLanguage('See ya!')).toBe('english');
  });
});
