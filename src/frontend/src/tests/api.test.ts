
import {
    afterEach,
    beforeEach,
    describe,
    expect,
    it,
    vi,
} from "vitest";

import { apiRequest, ApiError } from "../services/api";

describe("apiRequest", () => {
    const fetchMock = vi.fn();

    beforeEach(() => {
        fetchMock.mockReset();
        vi.stubGlobal("fetch", fetchMock);
    });

    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("includes session credentials by default", async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ id: 1 }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );

        await apiRequest("/api/test");

        expect(fetchMock).toHaveBeenCalledWith(
            "/api/test",
            expect.objectContaining({
                credentials: "include",
            }),
        );
    });

    it("sets default JSON headers for JSON requests", async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ success: true }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );

        await apiRequest("/api/test", {
            method: "POST",
            body: JSON.stringify({ name: "Test" }),
        });

        const options = fetchMock.mock.calls[0][1] as RequestInit;
        const headers = new Headers(options.headers);

        expect(headers.get("Accept")).toBe("application/json");
        expect(headers.get("Content-Type")).toBe("application/json");
    });

    it("preserves explicitly supplied headers and credentials", async () => {
        fetchMock.mockResolvedValue(
            new Response(JSON.stringify({ success: true }), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );

        await apiRequest("/api/test", {
            credentials: "omit",
            headers: {
                Accept: "application/vnd.api+json",
                "Content-Type": "application/vnd.api+json",
                "X-Request-ID": "test-123",
            },
        });

        const options = fetchMock.mock.calls[0][1] as RequestInit;
        const headers = new Headers(options.headers);

        expect(options.credentials).toBe("omit");
        expect(headers.get("Accept")).toBe(
            "application/vnd.api+json",
        );
        expect(headers.get("Content-Type")).toBe(
            "application/vnd.api+json",
        );
        expect(headers.get("X-Request-ID")).toBe("test-123");
    });

    it("returns parsed JSON on success", async () => {
        const payload = { id: 1, name: "Portfolio" };

        fetchMock.mockResolvedValue(
            new Response(JSON.stringify(payload), {
                status: 200,
                headers: { "Content-Type": "application/json" },
            }),
        );

        await expect(
            apiRequest("/api/test"),
        ).resolves.toEqual(payload);
    });

    it("returns undefined for HTTP 204", async () => {
        fetchMock.mockResolvedValue(
            new Response(null, { status: 204 }),
        );

        await expect(
            apiRequest("/api/test"),
        ).resolves.toBeUndefined();
    });

    it("throws ApiError with the server-provided error message", async () => {
        fetchMock.mockResolvedValue(
            new Response(
                JSON.stringify({ error: "Authentication required" }),
                {
                    status: 401,
                    headers: { "Content-Type": "application/json" },
                },
            ),
        );

        await expect(
            apiRequest("/api/test"),
        ).rejects.toMatchObject({
            name: "ApiError",
            message: "Authentication required",
            status: 401,
        });
    });

    it("uses the fallback message when the error response has no message", async () => {
        fetchMock.mockResolvedValue(
            new Response("Internal Server Error", {
                status: 500,
            }),
        );

        await expect(
            apiRequest(
                "/api/test",
                {},
                "Unable to retrieve data",
            ),
        ).rejects.toMatchObject({
            message: "Unable to retrieve data",
            status: 500,
        });
    });

    it("exposes the HTTP status through ApiError", () => {
        const error = new ApiError("Not found", 404);

        expect(error).toBeInstanceOf(Error);
        expect(error.name).toBe("ApiError");
        expect(error.message).toBe("Not found");
        expect(error.status).toBe(404);
    });

    it("preserves structured import validation errors", async () => {
        const payload = {
            error: {
                code: "IMPORT_VALIDATION_FAILED",
                message: "The uploaded report contains validation errors.",
                details: {
                    errors: [
                        { rowNumber: 12, message: "Unknown ISIN" },
                        { rowNumber: 18, message: "Invalid quantity" },
                    ],
                },
            },
        };

        fetchMock.mockResolvedValue(
            new Response(JSON.stringify(payload), { status: 400 }),
        );

        try {
            await apiRequest("/api/import");
            throw new Error("Expected request to fail");
        } catch (error) {
            expect(error).toBeInstanceOf(ApiError);
            expect(error).toMatchObject({
                message: payload.error.message,
                status: 400,
                payload,
            });
        }
    });

    it("preserves the original payload for ordinary string errors", async () => {
        const payload = { error: "Authentication required" };

        fetchMock.mockResolvedValue(
            new Response(JSON.stringify(payload), { status: 401 }),
        );

        try {
            await apiRequest("/api/test");
            throw new Error("Expected request to fail");
        } catch (error) {
            expect(error).toMatchObject({
                message: "Authentication required",
                status: 401,
                payload,
            });
        }
    });
});
