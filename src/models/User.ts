import { Schema, type InferSchemaType } from 'mongoose';
import { ROLES } from '@/domain/types';
import { modelFor, ObjectId } from './common';

export const USER_STATUSES = ['pending', 'active', 'disabled'] as const;
export type UserStatus = (typeof USER_STATUSES)[number];

const userSchema = new Schema(
  {
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    name: { type: String, required: true, trim: true },
    picture: { type: String },
    status: { type: String, enum: USER_STATUSES, default: 'pending', index: true },
    roles: { type: [{ type: String, enum: ROLES }], default: [] },
    baseCostCentreId: { type: ObjectId, ref: 'CostCentre' },
    l1ApproverId: { type: ObjectId, ref: 'User' },
    l2ApproverId: { type: ObjectId, ref: 'User' },
    lastSignInAt: { type: Date },
  },
  { timestamps: true },
);

export type UserDoc = InferSchemaType<typeof userSchema> & { _id: import('./common').Id };
export const User = modelFor('User', userSchema);
