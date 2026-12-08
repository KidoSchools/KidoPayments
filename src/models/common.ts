import mongoose, { Schema, type Model } from 'mongoose';

export const { ObjectId } = Schema.Types;
export type Id = mongoose.Types.ObjectId;

/** Reuses a compiled model across hot reloads. */
export function modelFor<T>(name: string, schema: Schema<T>): Model<T> {
  return (mongoose.models[name] as Model<T> | undefined) ?? mongoose.model<T>(name, schema);
}

export const toId = (value: string | Id): Id =>
  typeof value === 'string' ? new mongoose.Types.ObjectId(value) : value;

export const isValidId = (value: unknown): value is string =>
  typeof value === 'string' && mongoose.Types.ObjectId.isValid(value) && /^[a-f\d]{24}$/i.test(value);
