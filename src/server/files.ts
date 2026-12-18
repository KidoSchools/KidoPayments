import { randomUUID } from 'node:crypto';
import { canViewBill } from '@/domain/access';
import type { BillStatus } from '@/domain/types';
import { config } from '@/lib/config';
import { badRequest, notFound } from '@/lib/errors';
import { isValidId } from '@/models/common';
import { Approval } from '@/models/Approval';
import { Bill } from '@/models/Bill';
import { FileObject } from '@/models/Support';
import { Vendor } from '@/models/Vendor';
import type { Actor } from './context';
import { canEditVendorDetails } from './vendors';
import { storage } from './storage';

export type UploadPurpose = 'bill' | 'document' | 'approval' | 'vendor' | 'csv';

const TYPES = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  heic: 'image/heic',
  eml: 'message/rfc822',
  msg: 'application/vnd.ms-outlook',
  csv: 'text/csv',
} as const;
type Ext = keyof typeof TYPES;

const ALLOWED: Record<UploadPurpose, Ext[]> = {
  bill: ['pdf', 'jpg', 'png', 'webp', 'heic'],
  document: ['pdf', 'jpg', 'png', 'webp', 'heic', 'eml', 'msg'],
  approval: ['pdf', 'eml', 'msg', 'jpg', 'png'],
  vendor: ['pdf', 'jpg', 'png', 'webp'],
  csv: ['csv'],
};

/** Works out the real file type from its first bytes (and the name for text formats). */
export function sniffType(data: Buffer, name: string): Ext | null {
  const hex = data.subarray(0, 12).toString('hex');
  if (data.subarray(0, 5).toString('latin1') === '%PDF-') return 'pdf';
  if (hex.startsWith('ffd8ff')) return 'jpg';
  if (hex.startsWith('89504e470d0a1a0a')) return 'png';
  if (data.subarray(0, 4).toString('latin1') === 'RIFF' && data.subarray(8, 12).toString('latin1') === 'WEBP') return 'webp';
  if (data.subarray(4, 12).toString('latin1').match(/^ftyp(heic|heix|mif1|msf1)/)) return 'heic';
  if (hex.startsWith('d0cf11e0a1b11ae1') && /\.msg$/i.test(name)) return 'msg';
  const lower = name.toLowerCase();
  const looksText = !data.subarray(0, 2048).includes(0);
  if (looksText && lower.endsWith('.eml')) return 'eml';
  if (looksText && lower.endsWith('.csv')) return 'csv';
  return null;
}

export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  return base.replace(/[^\w.\- ()]+/g, '_').slice(0, 120) || 'file';
}

export async function saveUpload(actor: Actor, file: { name: string; data: Buffer }, purpose: UploadPurpose) {
  const maxBytes = config().MAX_UPLOAD_MB * 1024 * 1024;
  if (file.data.length === 0) throw badRequest('That file is empty.');
  if (file.data.length > maxBytes) throw badRequest(`Files can be up to ${config().MAX_UPLOAD_MB} MB.`);
  const ext = sniffType(file.data, file.name);
  if (!ext || !ALLOWED[purpose].includes(ext)) {
    throw badRequest(`Upload a ${ALLOWED[purpose].map((e) => e.toUpperCase()).join(', ')} file.`);
  }
  const now = new Date();
  const key = `${purpose}/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;
  await storage().put(key, file.data, TYPES[ext]);
  const doc = await FileObject.create({ key, name: cleanFileName(file.name), contentType: TYPES[ext], size: file.data.length, uploadedBy: actor.id });
  return { id: String(doc._id), name: doc.name, contentType: doc.contentType, size: doc.size };
}

/** Whether the person may open a file: they uploaded it, or it belongs to something they can see. */
export async function canOpenFile(actor: Actor, fileId: string): Promise<boolean> {
  const file = await FileObject.findById(fileId).lean();
  if (!file) return false;
  if (String(file.uploadedBy) === actor.id) return true;
  const isFinanceOrAdmin = actor.roles.includes('finance') || actor.roles.includes('admin');

  const bills = await Bill.find({ $or: [{ billFileId: file._id }, { otherFileIds: file._id }] })
    .select('requesterId status l1ApproverId l2ApproverId')
    .lean();
  for (const b of bills) {
    if (
      canViewBill(actor, {
        requesterId: String(b.requesterId),
        status: b.status as BillStatus,
        l1ApproverId: b.l1ApproverId ? String(b.l1ApproverId) : null,
        l2ApproverId: b.l2ApproverId ? String(b.l2ApproverId) : null,
      })
    )
      return true;
  }
  // Earlier approvals and POs are shared references that requesters pick from.
  if (await Approval.exists({ fileIds: file._id })) return actor.roles.length > 0;
  const vendor = await Vendor.findOne({ 'documents.fileId': file._id }).select('status createdBy').lean();
  if (vendor) return isFinanceOrAdmin || (await canEditVendorDetails(actor, vendor));
  return false;
}

export async function readFileFor(actor: Actor, fileId: string) {
  if (!isValidId(fileId) || !(await canOpenFile(actor, fileId))) throw notFound('File not found.');
  const file = (await FileObject.findById(fileId).lean())!;
  return { name: file.name, contentType: file.contentType, data: await storage().get(file.key) };
}

/** Loads bytes for internal use (bill reading) after checking access. */
export async function loadOwnedFile(actor: Actor, fileId: string) {
  return readFileFor(actor, fileId);
}
