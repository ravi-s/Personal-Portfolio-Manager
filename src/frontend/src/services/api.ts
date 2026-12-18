
/** Represents an unsuccessful API response. */
export class ApiError extends Error {
    public readonly status: number;
    public readonly payload?: unknown;

    constructor(
        message: string,
        status: number,
        payload?: unknown,
    ) {
        super(message);
        this.name = "ApiError";
        this.status = status;
        this.payload = payload;
    }
}

/**
 * Sends a request and parses a successful response as JSON.
 *
 * Sets JSON-related headers when appropriate and includes credentials by
 * default. A `204 No Content` response resolves to `undefined`; other
 * unsuccessful responses reject with an {@link ApiError}.
 *
 * @param path Request URL or path.
 * @param options Fetch options to apply to the request.
 * @param fallbackErrorMessage Message used when an error response does not
 * contain a usable `error` field.
 * @returns The parsed response body.
 */
export async function apiRequest<T>(
    path: string,
    options: RequestInit = {},
    fallbackErrorMessage = "Request failed",
): Promise<T> {
    const headers = new Headers(options.headers);

    if (!headers.has("Accept")) {
        headers.set("Accept", "application/json");
    }

    // Do not set JSON Content-Type for FormData.
    const isFormData =
        typeof FormData !== "undefined" &&
        options.body instanceof FormData;

    if (options.body != null && !isFormData &&
        !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
    }

    const response = await fetch(path, {
        ...options,
        credentials: options.credentials ?? "include",
        headers,
    });

    if (!response.ok) {
        const payload: unknown = await response.json().catch(() => undefined);

        let message = fallbackErrorMessage;

        if (payload && typeof payload === "object" && "error" in payload) {
            const apiError = (payload as { error: unknown }).error;

            if (typeof apiError === "string") {
                message = apiError;
            } else if (
                apiError &&
                typeof apiError === "object" &&
                "message" in apiError &&
                typeof apiError.message === "string"
            ) {
                message = apiError.message;
            }
        }

        throw new ApiError(message, response.status, payload);
    }

    if (response.status === 204) {
        return undefined as T;
    }

    return await response.json() as T;
}
