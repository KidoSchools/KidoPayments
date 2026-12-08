/** An error with an HTTP status and a message that is safe to show the user. */
export class AppError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code: string = 'error',
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, details?: unknown) => new AppError(400, message, 'bad_request', details);
export const unauthorized = (message = 'Please sign in.') => new AppError(401, message, 'unauthorized');
export const forbidden = (message = 'You don’t have access to do that.') => new AppError(403, message, 'forbidden');
export const notFound = (message = 'Not found.') => new AppError(404, message, 'not_found');
export const conflict = (message: string, details?: unknown) => new AppError(409, message, 'conflict', details);
export const unavailable = (message: string) => new AppError(503, message, 'unavailable');
