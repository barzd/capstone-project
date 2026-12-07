import { useEffect, useState } from "react"
import { API_BASE_URL } from "./api-base-url"

type PickupUpdate = {
  id: string
  item_title: string
  scheduled_at: string
  pickup_location: string
  status: "scheduled" | "confirmed"
}

const pickupTimeFormat = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York",
  weekday: "short",
  month: "short",
  day: "numeric",
  year: "numeric",
  hour: "numeric",
  minute: "2-digit",
  timeZoneName: "short",
})

export default function Notifications({
  onSchedule,
}: {
  onSchedule: () => void
}) {
  const [updates, setUpdates] = useState<PickupUpdate[] | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(
          `${API_BASE_URL}/api/pickup-appointments/mine/`,
          {
            credentials: "include",
            signal: controller.signal,
          },
        )
        if (response.status === 401 || response.status === 403) {
          throw new Error("Please sign in again to view your pickup updates.")
        }
        if (!response.ok) throw new Error("Could not load your pickup updates.")
        const data = await response.json()
        if (!Array.isArray(data))
          throw new Error("Could not load your pickup updates.")
        setUpdates(data)
      } catch (error) {
        if (controller.signal.aborted) return
        setError(
          error instanceof Error
            ? error.message
            : "Could not load your pickup updates.",
        )
      }
    }

    void load()
    return () => controller.abort()
  }, [attempt])

  return (
    <section className="w-full max-w-6xl space-y-6 rounded-3xl border border-[#dce9e3] bg-white p-6 shadow-sm sm:p-8">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold text-[#17212b]">Notifications</h1>
          <p className="mt-2 text-sm text-[#64748b]">
            See the latest status of each pickup you scheduled.
          </p>
        </div>
        <button
          className="rounded-xl bg-[#006747] px-5 py-3 text-sm font-semibold text-white hover:bg-[#00523a]"
          onClick={onSchedule}
          type="button"
        >
          Schedule pickup
        </button>
      </div>
      {error ? (
        <div className="rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
          <p role="alert">{error}</p>
          <button
            className="mt-2 font-semibold underline"
            onClick={() => {
              setError("")
              setAttempt((previous) => previous + 1)
            }}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : updates === null ? (
        <p role="status" className="text-sm text-[#64748b]">
          Loading pickup updates…
        </p>
      ) : updates.length === 0 ? (
        <p className="rounded-xl bg-slate-50 p-4 text-sm text-[#64748b]">
          Your pickup updates will appear here after you schedule an
          appointment.
        </p>
      ) : (
        <ul className="space-y-3">
          {updates.map((update) => (
            <li
              className="rounded-2xl border border-[#dce9e3] p-4"
              key={update.id}
            >
              <p className="text-sm font-semibold text-[#006747]">
                {update.status === "confirmed"
                  ? "Pickup completed"
                  : "Pickup scheduled"}
              </p>
              <h2 className="mt-1 font-semibold text-[#17212b]">
                {update.item_title}
              </h2>
              <p className="mt-1 text-sm text-[#64748b]">
                <time dateTime={update.scheduled_at}>
                  {pickupTimeFormat.format(new Date(update.scheduled_at))}
                </time>
                {" · "}
                {update.pickup_location}
              </p>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
