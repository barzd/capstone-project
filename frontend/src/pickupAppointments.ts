export type PickupDraft = {
  name: string
  pickupDate: string
  pickupTime: string
  pickupLocation: string
}

const apiBaseUrl = (
  import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:8000`
).replace(/\/$/, "")

function getErrorMessage(payload: unknown): string | null {
  if (typeof payload !== "object" || payload === null) return null
  if ("detail" in payload && typeof payload.detail === "string") {
    return payload.detail
  }
  for (const value of Object.values(payload)) {
    if (Array.isArray(value) && typeof value[0] === "string") {
      return value[0]
    }
  }
  return null
}

async function readJsonResponse(response: Response): Promise<unknown | null> {
  const body = await response.text()
  if (!body) return null
  try {
    return JSON.parse(body)
  } catch {
    return null
  }
}

async function getCsrfToken(): Promise<string> {
  const response = await fetch(`${apiBaseUrl}/api/auth/csrf/`, {
    credentials: "include",
  })
  if (!response.ok) {
    throw new Error(
      `Could not verify the request (HTTP ${response.status}). Refresh and retry.`,
    )
  }

  const payload = await readJsonResponse(response)
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("csrfToken" in payload) ||
    typeof payload.csrfToken !== "string"
  ) {
    throw new Error(
      `The server returned an invalid CSRF response (HTTP ${response.status}).`,
    )
  }
  return payload.csrfToken
}

export async function createPickupAppointment(
  itemId: string,
  draft: PickupDraft,
): Promise<void> {
  const csrfToken = await getCsrfToken()
  const response = await fetch(`${apiBaseUrl}/api/pickup-appointments/`, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-CSRFToken": csrfToken,
    },
    credentials: "include",
    body: JSON.stringify({
      item_id: itemId,
      name: draft.name,
      scheduled_at: new Date(
        `${draft.pickupDate}T${draft.pickupTime}`,
      ).toISOString(),
      pickup_location: draft.pickupLocation,
    }),
  })
  const payload = await readJsonResponse(response)
  if (!response.ok) {
    throw new Error(
      getErrorMessage(payload) ??
        `Could not schedule pickup (HTTP ${response.status}).`,
    )
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("id" in payload) ||
    !("scheduled_at" in payload)
  ) {
    throw new Error(
      `The server returned an invalid pickup receipt (HTTP ${response.status}). Refresh and check your appointments.`,
    )
  }
}

export async function confirmPickupAppointment(
  appointmentId: string,
): Promise<void> {
  const csrfToken = await getCsrfToken()
  const response = await fetch(
    `${apiBaseUrl}/api/pickup-appointments/${encodeURIComponent(appointmentId)}/confirm/`,
    {
      method: "POST",
      headers: {
        Accept: "application/json",
        "X-CSRFToken": csrfToken,
      },
      credentials: "include",
    },
  )
  const payload = await readJsonResponse(response)
  if (!response.ok) {
    throw new Error(
      getErrorMessage(payload) ??
        `Could not confirm pickup (HTTP ${response.status}).`,
    )
  }
  if (
    typeof payload !== "object" ||
    payload === null ||
    !("status" in payload) ||
    payload.status !== "confirmed"
  ) {
    throw new Error(
      `The server returned an invalid confirmation response (HTTP ${response.status}).`,
    )
  }
}
