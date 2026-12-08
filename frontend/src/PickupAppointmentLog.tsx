import { useEffect, useState } from "react"
import { confirmPickupAppointment } from "./pickupAppointments"
import { useConfirmation } from "./ConfirmationDialog"

const apiBaseUrl = (
  import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:8000`
).replace(/\/$/, "")

type Appointment = {
  id: string
  item_id: string
  item_title: string
  name: string
  email: string
  scheduled_at: string
  pickup_location: string
  status: "scheduled" | "confirmed"
}

function parseAppointments(payload: unknown): Appointment[] {
  const records = Array.isArray(payload)
    ? payload
    : typeof payload === "object" &&
        payload !== null &&
        "results" in payload &&
        Array.isArray(payload.results)
      ? payload.results
      : null
  if (!records) {
    throw new Error("The server returned an invalid pickup appointment list.")
  }

  return records.map((record) => {
    const status =
      typeof record === "object" &&
      record !== null &&
      "status" in record
        ? record.status
        : "scheduled"

    if (
      typeof record !== "object" ||
      record === null ||
      !("id" in record) ||
      !("item_id" in record) ||
      !("item_title" in record) ||
      !("name" in record) ||
      !("email" in record) ||
      !("scheduled_at" in record) ||
      !("pickup_location" in record) ||
      typeof record.scheduled_at !== "string" ||
      (status !== "scheduled" && status !== "confirmed")
    ) {
      throw new Error("The server returned an incomplete pickup appointment.")
    }

    return {
      id: String(record.id),
      item_id: String(record.item_id),
      item_title: typeof record.item_title === "string" ? record.item_title : "",
      name: typeof record.name === "string" ? record.name : "",
      email: typeof record.email === "string" ? record.email : "",
      scheduled_at: record.scheduled_at,
      pickup_location:
        typeof record.pickup_location === "string" ? record.pickup_location : "",
      status,
    }
  })
}

function formatScheduledAt(value: string): string {
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? "Invalid date" : date.toLocaleString()
}

export default function PickupAppointmentLog({
  onCountChange,
  onItemPickedUp,
}: {
  onCountChange: (count: number | null) => void
  onItemPickedUp: (itemId: string) => void
}) {
  const confirm = useConfirmation()
  const [appointments, setAppointments] = useState<Appointment[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [confirmingId, setConfirmingId] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()

    async function loadAppointments() {
      try {
        const response = await fetch(
          `${apiBaseUrl}/api/pickup-appointments/`,
          {
            headers: { Accept: "application/json" },
            credentials: "include",
            signal: controller.signal,
          },
        )
        if (response.status === 401 || response.status === 403) {
          throw new Error(
            "Sign in with a Django superuser account to view pickup appointments.",
          )
        }
        if (!response.ok) {
          throw new Error(
            `Could not load pickup appointments (HTTP ${response.status}).`,
          )
        }

        const loadedAppointments = parseAppointments(await response.json())
        setAppointments(loadedAppointments)
        onCountChange(loadedAppointments.length)
      } catch (loadError) {
        if (loadError instanceof Error && loadError.name === "AbortError") {
          return
        }
        onCountChange(null)
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load pickup appointments.",
        )
      } finally {
        if (!controller.signal.aborted) setIsLoading(false)
      }
    }

    void loadAppointments()
    return () => controller.abort()
  }, [onCountChange])

  async function confirmPickup(appointment: Appointment) {
    if (
      !(await confirm({
        title: "Confirm pickup?",
        message: `Confirm that ${appointment.name} picked up "${appointment.item_title}".`,
        confirmLabel: "Confirm pickup",
      }))
    ) {
      return
    }

    setConfirmingId(appointment.id)
    setActionError(null)
    try {
      await confirmPickupAppointment(appointment.id)
      onItemPickedUp(appointment.item_id)
      const updatedAppointments = appointments.map((entry) =>
        entry.id === appointment.id
          ? { ...entry, status: "confirmed" as const }
          : entry,
      )
      setAppointments(updatedAppointments)
      onCountChange(updatedAppointments.length)
    } catch (confirmError) {
      setActionError(
        confirmError instanceof Error
          ? confirmError.message
          : "Could not confirm pickup.",
      )
    } finally {
      setConfirmingId(null)
    }
  }

  return (
    <section className="overflow-hidden rounded-3xl border border-[#dce9e3] bg-white shadow-sm">
      <header className="border-b border-[#dce9e3] p-6 sm:p-8">
        <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.14em] text-[#006747] uppercase">
          Staff-only schedule
        </p>
        <h2 className="mt-2 font-['Outfit:Bold'] text-2xl font-bold text-[#17212b]">
          Pickup appointments
        </h2>
        <p className="mt-1 text-sm text-[#64748b]">
          Review scheduled pickups and confirm when an item has been collected.
        </p>
      </header>

      {actionError && (
        <p
          className="mx-6 mt-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          {actionError}
        </p>
      )}
      {error ? (
        <p
          className="m-6 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          {error}
        </p>
      ) : isLoading ? (
        <p className="px-6 py-12 text-center text-sm text-[#64748b]">
          Loading pickup appointments…
        </p>
      ) : appointments.length === 0 ? (
        <p className="px-6 py-12 text-center text-sm text-[#64748b]">
          No pickup appointments have been requested.
        </p>
      ) : (
        <div className="overflow-x-auto p-6 sm:p-8">
          <table className="w-full min-w-[900px] text-left text-sm">
            <thead>
              <tr className="border-b border-[#e8efeb] text-[#64748b]">
                <th className="pb-3 pr-4 font-medium">Item</th>
                <th className="pb-3 pr-4 font-medium">Name / contact</th>
                <th className="pb-3 pr-4 font-medium">Pickup time</th>
                <th className="pb-3 pr-4 font-medium">Location</th>
                <th className="pb-3 pr-4 font-medium">Status</th>
                <th className="pb-3 font-medium">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#e8efeb]">
              {appointments.map((appointment) => (
                <tr className="text-[#334155]" key={appointment.id}>
                  <td className="py-3 pr-4 font-semibold">
                    {appointment.item_title || "Found item"}
                  </td>
                  <td className="py-3 pr-4">
                    <span className="block">{appointment.name}</span>
                    <span className="text-xs text-[#64748b]">
                      {appointment.email}
                    </span>
                  </td>
                  <td className="py-3 pr-4">
                    {formatScheduledAt(appointment.scheduled_at)}
                  </td>
                  <td className="py-3 pr-4">{appointment.pickup_location}</td>
                  <td className="py-3 pr-4">
                    <span
                      className={`rounded-full px-2.5 py-1 text-xs font-semibold ${
                        appointment.status === "confirmed"
                          ? "bg-emerald-50 text-emerald-800"
                          : "bg-amber-50 text-amber-800"
                      }`}
                    >
                      {appointment.status === "confirmed"
                        ? "Confirmed"
                        : "Scheduled"}
                    </span>
                  </td>
                  <td className="py-3">
                    {appointment.status === "scheduled" ? (
                      <button
                        className="rounded-lg bg-[#006747] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#00523a] disabled:cursor-not-allowed disabled:opacity-60"
                        disabled={confirmingId !== null}
                        onClick={() => void confirmPickup(appointment)}
                        type="button"
                      >
                        {confirmingId === appointment.id
                          ? "Confirming…"
                          : "Confirm pickup"}
                      </button>
                    ) : (
                      <span className="text-xs text-[#64748b]">Complete</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
