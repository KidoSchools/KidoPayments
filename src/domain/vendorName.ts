/** Company-form words that vary between documents for the same vendor. */
const FORMS = new Set(['m', 's', 'ms', 'messrs', 'the', 'pvt', 'private', 'ltd', 'limited', 'llp', 'llc', 'inc', 'co', 'company', 'corp', 'corporation', 'opc']);

/**
 * A vendor name reduced for matching, so "M/s. Sri Sai Traders Pvt. Ltd." and
 * "SRI SAI TRADERS PRIVATE LIMITED" give the same key: "sri sai traders".
 */
export function vendorNameKey(name: string | null | undefined): string {
  const words = (name ?? '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter(Boolean);
  const kept = words.filter((w) => !FORMS.has(w));
  return (kept.length ? kept : words).join(' ');
}
