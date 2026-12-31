/** All notification texts. SMS templates must be registered on DLT with exactly this text. */
export const TEMPLATES = {
  INVITE_LINK: {
    channel: 'SMS',
    text: '{hostName} has invited you to {siteName}. Please add your details: {link}',
  },
  PASS_READY: { channel: 'SMS', text: 'Your visitor pass is ready: {link}' },
  VISITOR_ARRIVED: { channel: 'PUSH', text: '{visitorName} has arrived at {gateName}.' },
  /** QR and walk-in visitors go straight in: they wait inside for the person they came to meet. */
  VISITOR_WAITING: {
    channel: 'PUSH',
    text: '{visitorName} ({company}) is here to meet you for {purpose}. They are waiting inside.',
  },
} as const;

export type TemplateKey = keyof typeof TEMPLATES;

export interface OutboxDraft {
  channel: 'PUSH' | 'SMS';
  template: TemplateKey;
  /** PUSH: user id. SMS: phone number. */
  recipient: string;
  vars: Record<string, string>;
  visitId?: string;
}

const PLACEHOLDER = /\{(\w+)\}/g;

/** Fills a template. Throws when a variable is missing, so no half-filled message goes out. */
/** Values added after messages were already queued: older rows render with these instead of failing. */
const LATER_VARS: Record<string, string> = { purpose: 'a visit' };

export function renderTemplate(template: TemplateKey, vars: Record<string, string>): string {
  return TEMPLATES[template].text.replace(PLACEHOLDER, (_, name: string) => {
    const value = vars[name] ?? LATER_VARS[name];
    if (value === undefined) throw new Error(`Template ${template} is missing ${name}`);
    return value;
  });
}
