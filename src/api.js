const API_BASE_URL = (import.meta.env?.VITE_API_BASE_URL || "/api").replace(/\/+$/, "");

export class ApiError extends Error {
  constructor(
    message,
    { status = 0, isNetworkError = false, isAuthError = false, details = null } = {},
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.isNetworkError = isNetworkError;
    this.isAuthError = isAuthError;
    this.details = details;
  }
}

export async function apiRequest(
  path,
  { method = "GET", body, signal, fetchImpl = fetch } = {},
) {
  let response;
  try {
    response = await fetchImpl(`${API_BASE_URL}${path}`, {
      method,
      credentials: "include",
      headers: body === undefined ? undefined : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal,
    });
  } catch (error) {
    if (error?.name === "AbortError") {
      throw error;
    }
    throw new ApiError(
      "Unable to connect to the Nexora backend. Check that the server is running.",
      { isNetworkError: true, details: error?.message || null },
    );
  }

  if (
    response.status === 204 ||
    response.status === 205 ||
    response.status === 304
  ) {
    return null;
  }

  const rawText = await response.text();
  const trimmed = rawText.trim();
  const isGatewayFailure = [502, 503, 504].includes(response.status);

  if (!trimmed) {
    if (!response.ok) {
      if (isGatewayFailure) {
        throw new ApiError(
          `Unable to reach the Nexora backend server (${response.status}). Check that Wrangler is running.`,
          { status: response.status, isNetworkError: true },
        );
      }
      throw new ApiError(
        `Nexora request failed (${response.status}).`,
        { status: response.status, isAuthError: response.status === 401 },
      );
    }
    return null;
  }

  let payload;
  try {
    payload = JSON.parse(trimmed);
  } catch {
    if (isGatewayFailure) {
      throw new ApiError(
        `Unable to reach the Nexora backend server (${response.status}). Check that Wrangler is running.`,
        { status: response.status, isNetworkError: true },
      );
    }
    if (!response.ok) {
      throw new ApiError(
        `Nexora request failed (${response.status}). The server returned a non-JSON response.`,
        { status: response.status, isAuthError: response.status === 401 },
      );
    }
    throw new ApiError(
      "Received an unexpected non-JSON response from the Nexora server.",
      { status: response.status, isNetworkError: true },
    );
  }

  if (!response.ok) {
    const message =
      (payload && typeof payload === "object" && (payload.error || payload.message)) ||
      `Nexora request failed (${response.status}).`;
    throw new ApiError(message, {
      status: response.status,
      isAuthError: response.status === 401,
      isNetworkError: isGatewayFailure && !payload?.error,
      details: payload,
    });
  }

  return payload;
}
