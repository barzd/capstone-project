import { useState, type FormEvent } from "react"
import { STORAGE_LOCATIONS } from "./reportOptions"
import type { PickupDraft } from "./pickupAppointments"

const pickupTimePeriods = [
  { id: "morning", label: "Morning", start: 9 * 60, end: 12 * 60 },
  { id: "afternoon", label: "Afternoon", start: 12 * 60, end: 17 * 60 + 15 },
] as const

const pickupTimeSlots = Array.from({ length: 33 }, (_, index) => {
  const minutesAfterMidnight = 9 * 60 + index * 15
  const hour = String(Math.floor(minutesAfterMidnight / 60)).padStart(2, "0")
  const minute = String(minutesAfterMidnight % 60).padStart(2, "0")
  return { value: `${hour}:${minute}`, minutesAfterMidnight }
})

function localDateTimeValue(date: Date): string {
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60_000)
  return localDate.toISOString().slice(0, 16)
}

function formatPickupTime(value: string): string {
  const [hour, minute] = value.split(":").map(Number)
  return new Date(2000, 0, 1, hour, minute).toLocaleTimeString([], {
    hour: "numeric",
    minute: "2-digit",
  })
}

function nextPickupSlot(date: Date): Date {
  const openingTime = new Date(date)
  openingTime.setHours(9, 0, 0, 0)

  const nextSlot = new Date(date)
  nextSlot.setMinutes(Math.floor(date.getMinutes() / 15) * 15 + 15, 0, 0)
  if (date < openingTime) return openingTime

  const closingTime = new Date(date)
  closingTime.setHours(17, 0, 0, 0)
  if (nextSlot <= closingTime) return nextSlot

  const nextDayOpening = new Date(date)
  nextDayOpening.setDate(nextDayOpening.getDate() + 1)
  nextDayOpening.setHours(9, 0, 0, 0)
  return nextDayOpening
}

export default function PickupAppointmentForm({
  onContinue,
}: {
  onContinue: (draft: PickupDraft) => void
}) {
  const [name, setName] = useState("")
  const [pickupDate, setPickupDate] = useState("")
  const [pickupTime, setPickupTime] = useState("")
  const [selectedTimePeriod, setSelectedTimePeriod] = useState<
    (typeof pickupTimePeriods)[number]["id"] | null
  >(null)
  const [pickupLocation, setPickupLocation] = useState("")
  const [error, setError] = useState<string | null>(null)

  const now = new Date()
  const earliestSlot = localDateTimeValue(nextPickupSlot(now))
  const earliestDate = earliestSlot.slice(0, 10)
  const earliestTime = earliestSlot.slice(11, 16)

  function getAvailableTimes(periodId: string) {
    const period = pickupTimePeriods.find(({ id }) => id === periodId)
    if (!period) return []

    return pickupTimeSlots.filter(({ value, minutesAfterMidnight }) => {
      const isInPeriod =
        minutesAfterMidnight >= period.start &&
        minutesAfterMidnight < period.end
      const isAfterEarliest =
        pickupDate !== earliestDate || value >= earliestTime
      return isInPeriod && isAfterEarliest
    })
  }
  function continueToFoundItems(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const trimmedName = name.trim()
    if (!trimmedName) {
      setError("Enter your name.")
      return
    }
    if (!pickupTime) {
      setError("Choose a pickup time.")
      return
    }

    setError(null)
    onContinue({
      name: trimmedName,
      pickupDate,
      pickupTime,
      pickupLocation,
    })
  }

  return (
    <main className="w-full max-w-3xl space-y-6">
      <section className="rounded-3xl border border-[#dce9e3] bg-white p-6 shadow-sm sm:p-8">
        <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.14em] text-[#006747] uppercase">
          Pickup &amp; recovery · Step 1 of 2
        </p>
        <h1 className="mt-2 font-['Outfit:Bold'] text-3xl font-bold text-[#17212b]">
          Set your pickup details
        </h1>
        <p className="mt-2 text-sm leading-6 text-[#64748b]">
          Enter your name, preferred date and time, and pickup location. Next,
          choose the found item you are picking up.
        </p>

        {error && (
          <p
            className="mt-5 rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            {error}
          </p>
        )}

        <form className="mt-6 space-y-5" onSubmit={continueToFoundItems}>
          <label className="block">
            <span className="mb-2 block text-sm font-semibold text-[#17212b]">
              Name
            </span>
            <input
              autoComplete="name"
              className="w-full rounded-xl border border-[#cbd8d2] px-4 py-3 text-sm text-[#17212b] outline-none focus:border-[#006747] focus:ring-2 focus:ring-emerald-100"
              maxLength={150}
              onChange={(event) => setName(event.currentTarget.value)}
              required
              value={name}
            />
          </label>

          <label className="block">
            <span className="mb-2 block text-sm font-semibold text-[#17212b]">
              Pickup date
            </span>
            <input
              className="w-full rounded-xl border border-[#cbd8d2] px-3 py-2.5 text-sm text-[#17212b] outline-none focus:border-[#006747] focus:ring-2 focus:ring-emerald-100"
              min={earliestDate}
              onChange={(event) => {
                setPickupDate(event.currentTarget.value)
                setPickupTime("")
                setSelectedTimePeriod(null)
              }}
              required
              type="date"
              value={pickupDate}
            />
          </label>

          <fieldset>
            <legend className="mb-2 text-sm font-semibold text-[#17212b]">
              Pickup time
            </legend>
            <p className="mb-3 text-sm text-[#64748b]">
              Choose a time of day, then select a 15-minute slot.
            </p>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {pickupTimePeriods.map((period) => {
                const hasAvailableTimes =
                  getAvailableTimes(period.id).length > 0
                const isSelected = selectedTimePeriod === period.id

                return (
                  <button
                    aria-pressed={isSelected}
                    className={`rounded-xl border px-3 py-3 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                      isSelected
                        ? "border-[#006747] bg-emerald-50 text-[#00523a] ring-2 ring-emerald-100"
                        : "border-[#cbd8d2] bg-white text-[#334155] hover:border-[#006747] hover:bg-emerald-50"
                    }`}
                    disabled={!hasAvailableTimes || !pickupDate}
                    key={period.id}
                    onClick={() => {
                      setSelectedTimePeriod(period.id)
                      setPickupTime("")
                    }}
                    type="button"
                  >
                    {period.label}
                  </button>
                )
              })}
            </div>

            {selectedTimePeriod ? (
              <div
                aria-label="Available pickup times"
                className="mt-3 grid grid-cols-3 gap-2 sm:grid-cols-4"
                role="group"
              >
                {getAvailableTimes(selectedTimePeriod).map(({ value }) => (
                  <button
                    aria-pressed={pickupTime === value}
                    className={`rounded-lg border px-3 py-2.5 text-sm font-medium transition-colors ${
                      pickupTime === value
                        ? "border-[#006747] bg-[#006747] text-white"
                        : "border-[#dce9e3] bg-white text-[#334155] hover:border-[#006747] hover:bg-emerald-50"
                    }`}
                    key={value}
                    onClick={() => setPickupTime(value)}
                    type="button"
                  >
                    {formatPickupTime(value)}
                  </button>
                ))}
              </div>
            ) : (
              <p className="mt-3 rounded-xl bg-[#f8faf9] px-4 py-3 text-sm text-[#64748b]">
                {pickupDate
                  ? "Choose a time of day to see available slots."
                  : "Select your pickup date to see available times."}
              </p>
            )}
          </fieldset>

          <label className="block">
            <span className="mb-2 block text-sm font-semibold text-[#17212b]">
              Pickup location
            </span>
            <select
              className="w-full rounded-xl border border-[#cbd8d2] bg-white px-3 py-2.5 text-sm text-[#17212b] outline-none focus:border-[#006747] focus:ring-2 focus:ring-emerald-100"
              onChange={(event) =>
                setPickupLocation(event.currentTarget.value)
              }
              required
              value={pickupLocation}
            >
              <option value="">Select a staffed location</option>
              {STORAGE_LOCATIONS.map((location) => (
                <option key={location} value={location}>
                  {location}
                </option>
              ))}
            </select>
          </label>

          <button
            className="w-full rounded-xl bg-[#006747] px-5 py-3 font-semibold text-white transition-colors hover:bg-[#00523a]"
            disabled={!pickupTime}
            type="submit"
          >
            Continue to found items
          </button>
        </form>
      </section>
    </main>
  )
}
