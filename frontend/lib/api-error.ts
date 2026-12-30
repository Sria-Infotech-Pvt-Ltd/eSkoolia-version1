type Answer = { errors?: unknown; field_errors?: unknown };

/** What the server said when it refused a request: a sentence to show, and the reason for each field when it gave them. */
export class ApiError extends Error {
  status?: number;
  /** The whole answer, for pages that read more than the sentence. */
  details?: unknown;

  constructor(message: string, public errors?: Record<string, unknown>) {
    super(message);
    this.name = "ApiError";
  }

  static from(message: string, status: number, details: unknown): ApiError {
    const { errors, field_errors } = (details && typeof details === "object" ? details : {}) as Answer;
    const fields = errors ?? field_errors;
    const error = new ApiError(message, fields && typeof fields === "object" && !Array.isArray(fields) ? (fields as Record<string, unknown>) : undefined);
    error.status = status;
    error.details = details;
    return error;
  }
}
