import { describe, expect, it } from 'vitest';
import { getTwilioVoiceConfig, resolveLanguage, resolveLanguageFromPhone } from './language.js';
import { isExplicitFarmerConfirmation } from './agent.js';

describe('Bilingual Phone-Number Language Detection', () => {
  it('routes Indonesian numbers (+62, 62..., 08...) to Indonesian', () => {
    expect(resolveLanguageFromPhone('+6281234567890')).toBe('id');
    expect(resolveLanguageFromPhone('+62 812-3456-7890')).toBe('id');
    expect(resolveLanguageFromPhone('6281234567890')).toBe('id');
    expect(resolveLanguageFromPhone('081234567890')).toBe('id');
    expect(resolveLanguageFromPhone('')).toBe('id');
    expect(resolveLanguageFromPhone(undefined)).toBe('id');
  });

  it('routes non-Indonesian international numbers (+1, +44, +65, +81) to English', () => {
    expect(resolveLanguageFromPhone('+14155550199')).toBe('en');
    expect(resolveLanguageFromPhone('+1 606-715-7217')).toBe('en');
    expect(resolveLanguageFromPhone('+447700900123')).toBe('en');
    expect(resolveLanguageFromPhone('+6591234567')).toBe('en');
    expect(resolveLanguageFromPhone('+819012345678')).toBe('en');
  });

  it('honors explicit language overrides over phone country code', () => {
    expect(resolveLanguage('id', '+819012345678')).toBe('id');
    expect(resolveLanguage('en', '+6281234567890')).toBe('en');
    expect(resolveLanguage('en-US', '+6281234567890')).toBe('en');
    expect(resolveLanguage('auto', '+14155550199')).toBe('en');
    expect(resolveLanguage('auto', '+6281234567890')).toBe('id');
  });

  it('returns matching Twilio ConversationRelay voice configuration', () => {
    const idCfg = getTwilioVoiceConfig('id');
    expect(idCfg.twilioLanguage).toBe('id-ID');
    expect(idCfg.welcomeGreeting).toContain('Halo');

    const enCfg = getTwilioVoiceConfig('en');
    expect(enCfg.twilioLanguage).toBe('en-US');
    expect(enCfg.welcomeGreeting).toContain('Hello');
  });

  it('recognizes unambiguous English confirmations while rejecting English questions/hesitations', () => {
    expect(isExplicitFarmerConfirmation('Yes, I agree')).toBe(true);
    expect(isExplicitFarmerConfirmation('Yes, please submit')).toBe(true);
    expect(isExplicitFarmerConfirmation('Sure, go ahead')).toBe(true);
    expect(isExplicitFarmerConfirmation('Confirmed')).toBe(true);
    expect(isExplicitFarmerConfirmation('Yes, but can you raise the price?')).toBe(false);
    expect(isExplicitFarmerConfirmation('Maybe, let me think')).toBe(false);
    expect(isExplicitFarmerConfirmation('When do I get paid?')).toBe(false);
  });
});
