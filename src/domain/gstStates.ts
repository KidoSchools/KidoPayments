/**
 * Indian states and union territories with their GST state codes (the first two digits of a
 * GSTIN) and the two-letter codes Zoho Books uses for source and destination of supply.
 */
export interface GstState {
  gst: string;
  code: string;
  name: string;
  /** Other ways the name is written on bills. */
  aka?: string[];
}

export const GST_STATES: GstState[] = [
  { gst: '01', code: 'JK', name: 'Jammu and Kashmir' },
  { gst: '02', code: 'HP', name: 'Himachal Pradesh' },
  { gst: '03', code: 'PB', name: 'Punjab' },
  { gst: '04', code: 'CH', name: 'Chandigarh' },
  { gst: '05', code: 'UK', name: 'Uttarakhand', aka: ['Uttaranchal'] },
  { gst: '06', code: 'HR', name: 'Haryana' },
  { gst: '07', code: 'DL', name: 'Delhi', aka: ['New Delhi', 'NCT of Delhi'] },
  { gst: '08', code: 'RJ', name: 'Rajasthan' },
  { gst: '09', code: 'UP', name: 'Uttar Pradesh' },
  { gst: '10', code: 'BR', name: 'Bihar' },
  { gst: '11', code: 'SK', name: 'Sikkim' },
  { gst: '12', code: 'AR', name: 'Arunachal Pradesh' },
  { gst: '13', code: 'NL', name: 'Nagaland' },
  { gst: '14', code: 'MN', name: 'Manipur' },
  { gst: '15', code: 'MZ', name: 'Mizoram' },
  { gst: '16', code: 'TR', name: 'Tripura' },
  { gst: '17', code: 'ML', name: 'Meghalaya' },
  { gst: '18', code: 'AS', name: 'Assam' },
  { gst: '19', code: 'WB', name: 'West Bengal' },
  { gst: '20', code: 'JH', name: 'Jharkhand' },
  { gst: '21', code: 'OR', name: 'Odisha', aka: ['Orissa'] },
  { gst: '22', code: 'CG', name: 'Chhattisgarh' },
  { gst: '23', code: 'MP', name: 'Madhya Pradesh' },
  { gst: '24', code: 'GJ', name: 'Gujarat' },
  { gst: '26', code: 'DN', name: 'Dadra and Nagar Haveli and Daman and Diu', aka: ['Daman and Diu', 'Dadra and Nagar Haveli'] },
  { gst: '27', code: 'MH', name: 'Maharashtra' },
  { gst: '29', code: 'KA', name: 'Karnataka' },
  { gst: '30', code: 'GA', name: 'Goa' },
  { gst: '31', code: 'LD', name: 'Lakshadweep' },
  { gst: '32', code: 'KL', name: 'Kerala' },
  { gst: '33', code: 'TN', name: 'Tamil Nadu', aka: ['Tamilnadu'] },
  { gst: '34', code: 'PY', name: 'Puducherry', aka: ['Pondicherry'] },
  { gst: '35', code: 'AN', name: 'Andaman and Nicobar Islands' },
  { gst: '36', code: 'TS', name: 'Telangana' },
  { gst: '37', code: 'AP', name: 'Andhra Pradesh' },
  { gst: '38', code: 'LA', name: 'Ladakh' },
];

const key = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z]/g, '');
const byCode = new Map(GST_STATES.map((s) => [s.code, s]));
const byGst = new Map(GST_STATES.map((s) => [s.gst, s]));
const byName = new Map(GST_STATES.flatMap((s) => [s.name, ...(s.aka ?? [])].map((n) => [key(n), s] as const)));

/** The state a GSTIN is registered in (its first two digits), or null. */
export function stateOfGstin(gstin: string | null | undefined): GstState | null {
  const g = (gstin ?? '').trim().toUpperCase();
  return /^\d{2}[A-Z0-9]{13}$/.test(g) ? (byGst.get(g.slice(0, 2)) ?? null) : null;
}

/**
 * A state from how it is written on a bill: "Tamil Nadu", "TAMILNADU", "TN", "33" or
 * "Tamil Nadu (33)". Null when it can't be told.
 */
export function findState(text: string | null | undefined): GstState | null {
  const t = (text ?? '').trim();
  if (!t) return null;
  const upper = t.toUpperCase();
  if (byCode.has(upper)) return byCode.get(upper)!;
  if (/^\d{1,2}$/.test(t)) return byGst.get(t.padStart(2, '0')) ?? null;
  const named = byName.get(key(t.replace(/\(.*?\)/g, ''))) ?? byName.get(key(t.split(/\s[-–,/]\s|,|\(/)[0]));
  if (named) return named;
  const code = /\b(\d{2})\b/.exec(t)?.[1];
  return code ? (byGst.get(code) ?? null) : null;
}

export const stateName = (code: string | null | undefined) => (code ? (byCode.get(code)?.name ?? code) : '');
