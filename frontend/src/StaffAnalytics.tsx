import { useEffect, useState } from "react"
import { API_BASE_URL } from "./api-base-url"

type CountRow = [label: string, count: number]

type Analytics = {
  report_count: number
  recovered_count: number
  recovery_rate: number | null
  average_hours: number | null
  timed_recoveries: number
  lost_categories: CountRow[]
  locations: CountRow[]
  competing_claims: [itemId: string, title: string, accountCount: number][]
  failed_verifications: CountRow[]
  report_bursts: CountRow[]
}

const cardClass = "rounded-2xl border border-[#dce9e3] bg-white p-5 shadow-sm"

function CountTable({
  title,
  description,
  label,
  countLabel,
  rows,
  empty,
}: {
  title: string
  description: string
  label: string
  countLabel: string
  rows: CountRow[]
  empty: string
}) {
  return (
    <section className={cardClass}>
      <h3 className="text-lg font-semibold text-[#17212b]">{title}</h3>
      <p className="mt-1 text-sm leading-6 text-[#64748b]">{description}</p>
      {rows.length === 0 ? (
        <p className="mt-4 text-sm text-[#64748b]">{empty}</p>
      ) : (
        <table aria-label={title} className="mt-4 w-full break-words text-sm">
          <thead className="text-[#64748b]">
            <tr className="border-b border-[#dce9e3]">
              <th className="py-2 pr-3 text-left font-semibold" scope="col">
                {label}
              </th>
              <th className="py-2 text-right font-semibold" scope="col">
                {countLabel}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#e8efeb] text-[#17212b]">
            {rows.map(([name, count]) => (
              <tr key={name}>
                <th
                  className="py-2 pr-3 text-left font-medium [overflow-wrap:anywhere]"
                  scope="row"
                >
                  {name}
                </th>
                <td className="py-2 text-right tabular-nums">
                  {count.toLocaleString()}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}

export default function StaffAnalytics() {
  const [data, setData] = useState<Analytics | null>(null)
  const [error, setError] = useState("")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()

    async function load() {
      try {
        const response = await fetch(`${API_BASE_URL}/api/staff/analytics/`, {
          credentials: "include",
          headers: { Accept: "application/json" },
          signal: controller.signal,
        })
        if (response.status === 401 || response.status === 403) {
          throw new Error(
            "Sign in with an administrator account to view analytics.",
          )
        }
        if (!response.ok) throw new Error("Could not load analytics.")
        const analytics: Analytics = await response.json()
        if (!controller.signal.aborted) setData(analytics)
      } catch (error) {
        if (controller.signal.aborted) return
        setError(
          error instanceof Error ? error.message : "Could not load analytics.",
        )
      }
    }

    void load()
    return () => controller.abort()
  }, [attempt])

  return (
    <div className="w-full max-w-6xl space-y-6">
      <header className="rounded-3xl bg-[#004f3a] p-7 text-white sm:p-9">
        <h1 className="text-3xl font-bold sm:text-4xl">
          Lost &amp; Found Analytics
        </h1>
      </header>

      {error ? (
        <div className={cardClass}>
          <p className="text-sm text-red-700" role="alert">
            {error}
          </p>
          <button
            className="mt-2 text-sm font-semibold text-[#006747] underline"
            onClick={() => {
              setError("")
              setAttempt((previous) => previous + 1)
            }}
            type="button"
          >
            Retry
          </button>
        </div>
      ) : !data ? (
        <p className="text-sm text-[#64748b]" role="status">
          Loading analytics…
        </p>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-xl font-bold text-[#17212b]">
              Recovery statistics
            </h2>
            <div className="grid gap-4 md:grid-cols-2">
              <div className={cardClass}>
                <h3 className="text-lg font-semibold text-[#17212b]">
                  Recovery rate
                </h3>
                <p className="mt-2 text-3xl font-bold text-[#006747]">
                  {data.recovery_rate === null
                    ? "Unavailable"
                    : `${data.recovery_rate.toFixed(1)}%`}
                </p>
                <p className="mt-2 text-sm text-[#64748b]">
                  {data.recovered_count.toLocaleString()} recovered out of{" "}
                  {data.report_count.toLocaleString()} lost and found reports.
                </p>
              </div>
              <div className={cardClass}>
                <h3 className="text-lg font-semibold text-[#17212b]">
                  Average recovery time
                </h3>
                <p className="mt-2 text-3xl font-bold text-[#006747]">
                  {data.average_hours === null
                    ? "Unavailable"
                    : `${data.average_hours.toFixed(1)} hours`}
                </p>
                <p className="mt-2 text-sm text-[#64748b]">
                  Time from submission to recovery for{" "}
                  {data.timed_recoveries.toLocaleString()} reports with a
                  recorded recovery time.
                </p>
              </div>
              <CountTable
                title="Most frequently lost categories"
                description="Includes open lost reports and items their owners marked as recovered."
                label="Category"
                countLabel="Reports"
                rows={data.lost_categories}
                empty="No lost categories to show yet."
              />
              <CountTable
                title="Busiest reported locations"
                description="Groups lost and found reports by location."
                label="Location"
                countLabel="Reports"
                rows={data.locations}
                empty="No reported locations to show yet."
              />
            </div>
          </section>
          <section className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-xl font-bold text-[#17212b]">
                Fraud review flags
              </h2>
              <a
                className="text-sm font-semibold text-[#006747] underline"
                href={`${API_BASE_URL}/admin/items/itemclaim/`}
              >
                Open claim verification log
              </a>
            </div>
            <div className="grid gap-4 lg:grid-cols-3">
              <CountTable
                title="Competing claims"
                description="Two or more accounts claimed or booked pickup for the same item in the last 7 days."
                label="Item"
                countLabel="Accounts"
                rows={data.competing_claims.map(([id, title, count]) => [
                  `${title} (${id})`,
                  count,
                ])}
                empty="No flags."
              />
              <CountTable
                title="Repeated failed verification"
                description="Three or more rejected claims for the same account in the last 24 hours."
                label="Account"
                countLabel="Rejections"
                rows={data.failed_verifications}
                empty="No flags."
              />
              <CountTable
                title="High reporting volume"
                description="Five or more reports from the same account in the last 24 hours."
                label="Account"
                countLabel="Reports"
                rows={data.report_bursts}
                empty="No flags."
              />
            </div>
          </section>
        </>
      )}
    </div>
  )
}
