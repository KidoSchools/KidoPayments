import { stateOfGstin } from './gstStates';
import { COMPANY_LABELS, type Company } from './types';

/** Short company names for messages. */
export const COMPANY_SHORT: Record<Company, string> = { kido: 'Kid-O', amelio: 'Amelio' };

export interface CentreRef {
  name: string;
  company?: Company | string | null;
}

/** The chosen cost centres that belong to the other company from the one the bill is billed to. */
export function centresOutside(billedTo: Company | null | undefined, centres: CentreRef[]): string[] {
  if (!billedTo) return [];
  return centres.filter((c) => (c.company === 'kido' || c.company === 'amelio') && c.company !== billedTo).map((c) => c.name);
}

/** The warning shown when some cost centres belong to the other company. */
export function outsideMessage(billedTo: Company, names: string[]): string {
  const other = COMPANY_SHORT[billedTo === 'kido' ? 'amelio' : 'kido'];
  const list = names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
  const be = names.length === 1 ? `is ${other === 'Amelio' ? 'an' : 'a'} ${other} cost centre` : `are ${other} cost centres`;
  return `${list} ${be}, but the bill is billed to ${COMPANY_LABELS[billedTo]}. In Zoho Books, ${names.length === 1 ? 'that part' : 'those parts'} will be booked to ${COMPANY_SHORT[billedTo]}’s Corporate.`;
}

/**
 * The Bill To GSTIN's state is the destination of supply. Returns a warning when the Bill To
 * address on the invoice is in a different state.
 */
export function billToStateWarning(gstin: string | null | undefined, addressState: string | null | undefined): string | null {
  const fromGstin = stateOfGstin(gstin);
  if (!fromGstin || !addressState || addressState === fromGstin.code) return null;
  return `The Bill To GSTIN is registered in ${fromGstin.name}, but the Bill To address is in another state. Check the invoice is addressed to the right branch.`;
}
