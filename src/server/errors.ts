// Jednotné chyby API: `{ "error": { "code": "SNAKE_CASE", "message": "česky", ...extra } }`.

export class ApiException extends Error {
  readonly code: string;
  readonly status: number;
  readonly extra: Record<string, unknown>;

  constructor(status: number, code: string, message: string, extra: Record<string, unknown> = {}) {
    super(message);
    this.name = 'ApiException';
    this.status = status;
    this.code = code;
    this.extra = extra;
  }

  toBody(): { error: { code: string; message: string; [key: string]: unknown } } {
    return { error: { code: this.code, message: this.message, ...this.extra } };
  }
}

export const notFound = (code: string, message: string) => new ApiException(404, code, message);
export const badRequest = (code: string, message: string, extra?: Record<string, unknown>) => new ApiException(400, code, message, extra);
export const conflict = (code: string, message: string, extra?: Record<string, unknown>) => new ApiException(409, code, message, extra);
export const unauthorized = (message = 'Chybí nebo je neplatný přístupový token.') => new ApiException(401, 'UNAUTHORIZED', message);
export const forbidden = (code: string, message: string) => new ApiException(403, code, message);
