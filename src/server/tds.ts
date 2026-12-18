import { netPayable, pickVendorTds, tdsAmount, type Amounts } from '@/domain/billMath';
import type { TdsSection } from '@/domain/types';
import { Bill } from '@/models/Bill';
import { Vendor, type VendorDoc } from '@/models/Vendor';

/**
 * TDS is only worked out once the vendor is verified: Finance sets the vendor's TDS while
 * verifying it, so a bill never carries a guess. Until then the bill shows no TDS and its
 * net is the gross amount. A rate Finance typed on the bill itself is never overwritten.
 */

const sid = (v: unknown) => (v ? String(v) : null);

export const amountsOf = (a: Partial<Record<keyof Amounts, number | null>> | null | undefined): Amounts => ({
  base: a?.base ?? 0,
  cgst: a?.cgst ?? 0,
  sgst: a?.sgst ?? 0,
  igst: a?.igst ?? 0,
  total: a?.total ?? 0,
});

type TdsVendor = Pick<VendorDoc, 'status' | 'tdsRates' | 'ldc'>;

/** The payment fields for a bill: TDS from a verified vendor, or none yet. */
export function tdsPayment(vendor: TdsVendor | null | undefined, bill: { categoryId?: unknown; amounts?: Parameters<typeof amountsOf>[0] }) {
  const amounts = amountsOf(bill.amounts);
  if (!vendor || vendor.status !== 'verified') {
    return { tdsSection: undefined, tdsRate: undefined, tdsAmount: undefined, net: netPayable(amounts, 0), tdsBy: undefined };
  }
  const tds = pickVendorTds(
    ((vendor.tdsRates ?? []) as { categoryId?: unknown; section: string; rate: number }[]).map((r) => ({ categoryId: sid(r.categoryId), section: r.section as TdsSection, rate: r.rate })),
    sid(bill.categoryId),
    vendor.ldc?.rate != null ? { rate: vendor.ldc.rate, validUntil: vendor.ldc.validUntil ?? null } : null,
  );
  const amount = tdsAmount(amounts.base, tds.rate);
  return { tdsSection: tds.section, tdsRate: tds.rate, tdsAmount: amount, net: netPayable(amounts, amount), tdsBy: 'vendor' as const };
}

/** Re-applies a vendor's TDS to its approved, unpaid bills (not ones where Finance set TDS by hand). */
export async function applyVendorTds(vendorId: unknown): Promise<number> {
  const vendor = await Vendor.findById(vendorId).select('status tdsRates ldc').lean();
  if (!vendor) return 0;
  const bills = await Bill.find({ vendorId: vendor._id, status: 'awaiting_finance', 'payment.tdsBy': { $ne: 'finance' } });
  for (const b of bills) {
    b.payment = { ...(b.payment ?? {}), ...tdsPayment(vendor, b) } as NonNullable<typeof b.payment>;
    await b.save();
  }
  return bills.length;
}
