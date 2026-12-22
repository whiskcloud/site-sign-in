export type ApiError = { code: string; message: string; fix?: string };

export class WhiskApiError extends Error {
  readonly api: ApiError | undefined;
  constructor(message: string, api: ApiError | undefined) {
    super(message);
    this.api = api;
  }
}

export const apiFailure = (status: number, error: ApiError | undefined) => new WhiskApiError(error?.message ?? `Whisk API ${status}`, error);

export const apiRequest = (body: unknown, method: string | undefined) => ({
  method: method ?? (body === undefined ? "GET" : "POST"),
  body: () => (body === undefined ? undefined : JSON.stringify(body)),
});

export const jsonHeaders = (token: string) => ({ "content-type": "application/json", authorization: `Bearer ${token}` });
