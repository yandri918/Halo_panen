export type SupportedLanguage = 'id' | 'en';
export type LanguagePreference = 'auto' | SupportedLanguage;

export interface TwilioVoiceConfig {
  lang: SupportedLanguage;
  twilioLanguage: 'id-ID' | 'en-US';
  ttsProvider: 'Google';
  transcriptionProvider: 'Deepgram';
  speechModel: 'nova-2-general';
  welcomeGreeting: string;
  errorReply: string;
  smsEmptyReply: string;
  smsErrorReply: string;
}

/**
 * Resolves spoken language from an E.164 phone number.
 * +62 (Indonesia) maps to Indonesian ('id'); other international numbers map to English ('en').
 * Missing or blank numbers default to Indonesian ('id').
 */
export function resolveLanguageFromPhone(phone?: string | null): SupportedLanguage {
  const cleaned = (phone ?? '').replace(/[\s()-]/g, '').trim();
  if (!cleaned) return 'id';
  if (cleaned.startsWith('+62') || cleaned.startsWith('08') || /^62\d{7,}$/.test(cleaned)) {
    return 'id';
  }
  return 'en';
}

/**
 * Resolves final language honoring an explicit override ('id' | 'en'),
 * or falling back to phone-number country-code detection when 'auto' or omitted.
 */
export function resolveLanguage(
  explicit?: string | null,
  phone?: string | null
): SupportedLanguage {
  const norm = (explicit ?? '').trim().toLowerCase();
  if (norm === 'id' || norm === 'id-id') return 'id';
  if (norm === 'en' || norm === 'en-us') return 'en';
  return resolveLanguageFromPhone(phone);
}

export function getTwilioVoiceConfig(lang: SupportedLanguage): TwilioVoiceConfig {
  if (lang === 'en') {
    return {
      lang: 'en',
      twilioLanguage: 'en-US',
      ttsProvider: 'Google',
      transcriptionProvider: 'Deepgram',
      speechModel: 'nova-2-general',
      welcomeGreeting:
        'Hello, this is the automated procurement assistant for Pengepul Tani Sejahtera. May I have your name and the harvest produce you would like to offer?',
      errorReply:
        'Sorry, there was a brief technical issue. Could you please repeat your last sentence?',
      smsEmptyReply:
        'Hello, please send your name, commodity and harvest weight in kg, and delivery method to submit an offer to Pengepul Tani Sejahtera.',
      smsErrorReply:
        'Sorry, the system is currently busy. Please resend your message in a moment.',
    };
  }

  return {
    lang: 'id',
    twilioLanguage: 'id-ID',
    ttsProvider: 'Google',
    transcriptionProvider: 'Deepgram',
    speechModel: 'nova-2-general',
    welcomeGreeting:
      'Halo, ini asisten pembelian otomatis dari Pengepul Tani Sejahtera. Boleh sebutkan nama Anda dan hasil panen yang ingin ditawarkan?',
    errorReply: 'Maaf, ada kendala teknis sebentar. Boleh diulangi ucapan terakhir Anda?',
    smsEmptyReply:
      'Halo, silakan kirim nama Anda, jumlah panen (kg), dan cara pengiriman untuk menawarkan hasil panen ke Pengepul Tani Sejahtera.',
    smsErrorReply:
      'Maaf, sistem sedang sibuk. Silakan kirim ulang pesan Anda sebentar lagi.',
  };
}
