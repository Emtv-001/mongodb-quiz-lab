import Admin from '../_models/Admin.js';
import Learner from '../_models/Learner.js';

const reserved = new Set(['admin@emtvtech.com', 'admin@mongodbquizlab.com']);
const escape = (value: string) => Array.from(value, char => '\\.^$|?*+()[]{}'.includes(char) ? '\\' + char : char).join('');

export function registrationEmailIdentity(email: string) {
  const [local, domain] = email.trim().toLowerCase().split('@');
  if (domain !== 'gmail.com' && domain !== 'googlemail.com') {
    const key = local + '@' + domain;
    return { key, matches: new RegExp('^' + escape(key) + '$', 'i') };
  }
  const mailbox = local.split('+')[0].replace(/\./g, '');
  const numbered = /^([a-z][a-z0-9]{2,}?)[0-9]+$/.exec(mailbox);
  const base = numbered?.[1] || mailbox;
  const basePattern = Array.from(base, escape).join('\\.*');
  // Gmail ignores dots and plus tags. Also group trailing numbered variants of the same stem.
  const digits = /^[a-z][a-z0-9]{2,}$/.test(base) ? '(?:\\.*[0-9])*' : '';
  return {
    key: base + '@gmail.com',
    matches: new RegExp('^' + basePattern + digits + '\\.*(?:\\+[^@]*)?@(?:gmail|googlemail)\\.com$', 'i')
  };
}

export async function registrationEmailExists(email: string) {
  if (reserved.has(email.toLowerCase().trim())) return true;
  const { key, matches } = registrationEmailIdentity(email);
  const [learner, admin] = await Promise.all([
    Learner.exists({ $or: [{ registrationEmailKey: key }, { email: matches }] }),
    Admin.exists({ email: matches })
  ]);
  return Boolean(learner || admin);
}
