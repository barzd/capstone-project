import { useEffect, useState } from "react"
import { ItemPhoto } from "./PhotoField"
import MyReports from "./MyReports"
import ReportMapButton from "./ReportMapButton"
import {
  fetchBookmarks,
  removeBookmark,
  saveBookmark,
  SignedOutError,
} from "./Bookmarks"
import {
  createPickupAppointment,
  type PickupDraft,
} from "./pickupAppointments"

const apiBaseUrl = (
  import.meta.env.VITE_API_URL ?? `http://${window.location.hostname}:8000`
).replace(/\/$/, "")
const lostItemsApiUrl = `${apiBaseUrl}/api/lost-items/`
const inventoryApiUrl = `${apiBaseUrl}/api/inventory/`

type ReportItem = {
  id: string
  title: string
  description: string
  category: string
  color: string
  location: string
  date: string
  inventory_status: string
  photo_url: string | null
}

function optionalText(value: unknown, field: string): string {
  if (value === undefined || value === null) return ""
  if (typeof value !== "string") {
    throw new Error(`An item has an invalid ${field} value.`)
  }
  return value
}

function parseReports(payload: unknown): ReportItem[] {
  let records: unknown[]

  if (Array.isArray(payload)) {
    records = payload
  } else if (
    typeof payload === "object" &&
    payload !== null &&
    "results" in payload &&
    Array.isArray(payload.results)
  ) {
    records = payload.results
  } else {
    throw new Error("The API returned an unexpected response.")
  }

  return records.map((record) => {
    if (
      typeof record !== "object" ||
      record === null ||
      !("id" in record) ||
      !("title" in record) ||
      typeof record.title !== "string"
    ) {
      throw new Error("An item is missing its ID or name.")
    }

    return {
      id: String(record.id),
      title: record.title,
      description: optionalText(
        "description" in record ? record.description : undefined,
        "description",
      ),
      category: optionalText(
        "category" in record ? record.category : undefined,
        "category",
      ),
      color: optionalText(
        "color" in record ? record.color : undefined,
        "color",
      ),
      location: optionalText(
        "location" in record ? record.location : undefined,
        "location",
      ),
      date: optionalText("date" in record ? record.date : undefined, "date"),
      inventory_status: optionalText(
        "inventory_status" in record ? record.inventory_status : undefined,
        "inventory status",
      ),
      photo_url:
        "photo_url" in record && typeof record.photo_url === "string"
          ? record.photo_url
          : null,
    }
  })
}

function formatDate(date: string): string {
  return date ? new Date(`${date}T00:00:00`).toLocaleDateString() : "—"
}

function ReportSection({
  title,
  description,
  items,
  isLoading,
  error,
  onSchedulePickup,
  schedulingItemId,
  scheduledItemIds,
  hasPickupDraft,
  selectedPickupItemId,
  bookmarkIds,
  bookmarkBusyId,
  onToggleBookmark,
  onOpenMap,
}: {
  title: string
  description: string
  items: ReportItem[]
  isLoading: boolean
  error: string | null
  onSchedulePickup?: (item: ReportItem) => void
  schedulingItemId?: string | null
  scheduledItemIds: Set<string>
  hasPickupDraft: boolean
  selectedPickupItemId: string | null
  /** Item ID -> bookmark ID for the items the user has saved. */
  bookmarkIds: Map<string, string>
  bookmarkBusyId: string | null
  onToggleBookmark: (item: ReportItem) => void
  onOpenMap: (building: string) => void
}) {
  return (
    <section className="overflow-hidden rounded-3xl border border-[#dce9e3] bg-white shadow-sm">
      <div className="flex flex-col justify-between gap-3 border-b border-[#dce9e3] p-6 sm:flex-row sm:items-center sm:p-8">
        <div>
          <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.14em] text-[#006747] uppercase">
            Community reports
          </p>
          <h2 className="mt-2 font-['Outfit:Bold'] text-2xl font-bold text-[#17212b]">
            {title}
          </h2>
          <p className="mt-1 text-sm text-[#64748b]">{description}</p>
        </div>
        <span className="w-fit rounded-full bg-emerald-50 px-3 py-1.5 font-['Figtree:SemiBold'] text-xs font-semibold text-[#006747]">
          {isLoading ? "Loading…" : `${items.length} items`}
        </span>
      </div>

      {error ? (
        <p className="px-6 py-10 text-center text-sm text-red-700" role="alert">
          {error}
        </p>
      ) : isLoading ? (
        <p className="px-6 py-10 text-center text-sm text-[#64748b]">
          Loading {title.toLowerCase()}…
        </p>
      ) : items.length === 0 ? (
        <p className="px-6 py-10 text-center text-sm text-[#64748b]">
          No {title.toLowerCase()} have been reported yet.
        </p>
      ) : (
        <ul className="divide-y divide-[#e8efeb]">
          {items.map((item) => (
            <li
              className="grid gap-3 px-6 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:px-8"
              key={item.id}
            >
              <div className="flex gap-4">
                <ItemPhoto title={item.title} url={item.photo_url} />
                <div>
                  <h3 className="font-['Figtree:SemiBold'] font-semibold text-[#17212b]">
                    {item.title}
                  </h3>
                  {selectedPickupItemId === item.id && (
                    <span className="selected-pickup-badge mt-1 inline-block rounded-full bg-emerald-50 px-2.5 py-1 text-xs font-semibold text-emerald-800">
                      Selected for pickup
                    </span>
                  )}
                  <p className="mt-1 text-sm text-[#64748b]">
                    {[item.category, item.color, item.location]
                      .filter(Boolean)
                      .join(" · ") || "No item details provided"}
                  </p>
                  <ReportMapButton location={item.location} onOpen={onOpenMap} />
                  {item.description && (
                    <p className="mt-2 whitespace-pre-wrap text-sm text-[#334155]">
                      {item.description}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-3 text-xs text-[#64748b]">
                <div className="flex items-center gap-3">
                  <span>{formatDate(item.date)}</span>
                  <code className="max-w-40 break-all rounded-md border border-[#dce3e0] bg-[#f8faf9] px-2 py-1 font-mono">
                    {item.id}
                  </code>
                </div>
                <button
                  aria-pressed={bookmarkIds.has(item.id)}
                  className={`rounded-lg px-3 py-2 text-sm font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                    bookmarkIds.has(item.id)
                      ? "bg-emerald-50 text-[#006747] hover:bg-emerald-100"
                      : "border border-[#cbd8d2] text-[#334155] hover:bg-emerald-50"
                  }`}
                  disabled={bookmarkBusyId !== null}
                  onClick={() => onToggleBookmark(item)}
                  title={
                    bookmarkIds.has(item.id)
                      ? "Remove from Saved Items"
                      : "Save to revisit later"
                  }
                  type="button"
                >
                  {bookmarkBusyId === item.id
                    ? bookmarkIds.has(item.id)
                      ? "Removing…"
                      : "Saving…"
                    : bookmarkIds.has(item.id)
                      ? "★ Saved"
                      : "☆ Save"}
                </button>
                {onSchedulePickup && item.inventory_status === "available" && (
                  <button
                    className="rounded-lg bg-[#006747] px-3 py-2 text-sm font-semibold text-white transition-colors hover:bg-[#00523a] disabled:cursor-not-allowed disabled:opacity-60"
                    disabled={
                      schedulingItemId !== null ||
                      scheduledItemIds.has(item.id)
                    }
                    onClick={() => onSchedulePickup(item)}
                    type="button"
                  >
                    {scheduledItemIds.has(item.id)
                      ? "Pickup scheduled"
                      : schedulingItemId === item.id
                        ? "Scheduling…"
                        : hasPickupDraft
                          ? "Schedule pickup"
                          : "Set pickup details"}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

export default function ReportsScreen({
  initialType = "lost",
  pickupDraft,
  onPickupScheduled,
  onClearPickupItem,
  onStartPickup,
  onOpenMap,
  selectedPickupItemId,
}: {
  initialType?: "lost" | "found"
  pickupDraft: PickupDraft | null
  onPickupScheduled: () => void
  onClearPickupItem: () => void
  onStartPickup: (itemId?: string) => void
  onOpenMap: (building: string) => void
  selectedPickupItemId: string | null
}) {
  const [selectedType, setSelectedType] = useState<"lost" | "found" | "mine">(
    initialType,
  )
  const [myReportCount, setMyReportCount] = useState<number | null>(null)
  const [schedulingItemId, setSchedulingItemId] = useState<string | null>(null)
  const [scheduledItemIds, setScheduledItemIds] = useState<Set<string>>(
    () => new Set(),
  )
  const [appointmentError, setAppointmentError] = useState<string | null>(null)
  const [appointmentMessage, setAppointmentMessage] = useState<string | null>(
    null,
  )
  // Bumped after editing/deleting a report so the public lists reload.
  const [reloadKey, setReloadKey] = useState(0)
  const [lostItems, setLostItems] = useState<ReportItem[]>([])
  const [foundItems, setFoundItems] = useState<ReportItem[]>([])
  const [lostError, setLostError] = useState<string | null>(null)
  const [foundError, setFoundError] = useState<string | null>(null)
  const [isLoadingLost, setIsLoadingLost] = useState(true)
  const [isLoadingFound, setIsLoadingFound] = useState(true)
  const [bookmarkIds, setBookmarkIds] = useState<Map<string, string>>(
    () => new Map(),
  )
  const [bookmarkBusyId, setBookmarkBusyId] = useState<string | null>(null)
  const [bookmarkError, setBookmarkError] = useState<string | null>(null)

  // Which reports this user has saved. Signed-out users just see every
  // report as unsaved; clicking Save tells them to sign in.
  useEffect(() => {
    const controller = new AbortController()
    fetchBookmarks(controller.signal)
      .then((bookmarks) =>
        setBookmarkIds(
          new Map(bookmarks.map((bookmark) => [bookmark.itemId, bookmark.id])),
        ),
      )
      .catch(() => {
        // Not signed in or the server is unreachable: leave everything unsaved.
      })
    return () => controller.abort()
  }, [])

  async function toggleBookmark(item: ReportItem) {
    setBookmarkBusyId(item.id)
    setBookmarkError(null)
    try {
      const existingId = bookmarkIds.get(item.id)
      if (existingId) {
        await removeBookmark(existingId)
        setBookmarkIds((current) => {
          const next = new Map(current)
          next.delete(item.id)
          return next
        })
      } else {
        const bookmark = await saveBookmark(item.id)
        setBookmarkIds((current) => new Map(current).set(item.id, bookmark.id))
      }
    } catch (toggleError) {
      setBookmarkError(
        toggleError instanceof SignedOutError
          ? "Sign in to save reports."
          : toggleError instanceof Error
            ? toggleError.message
            : "Could not update your saved items.",
      )
    } finally {
      setBookmarkBusyId(null)
    }
  }

  useEffect(() => {
    const controller = new AbortController()

    async function load(url: string, type: "lost" | "found") {
      try {
        const response = await fetch(url, {
          headers: { Accept: "application/json" },
          credentials: "include",
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error(`Could not load reports (HTTP ${response.status}).`)
        }
        const items = parseReports(await response.json())
        if (type === "lost") setLostItems(items)
        else setFoundItems(items)
      } catch (loadError) {
        if (loadError instanceof Error && loadError.name === "AbortError") {
          return
        }
        const message =
          loadError instanceof Error
            ? loadError.message
            : "An unexpected error occurred while loading reports."
        if (type === "lost") setLostError(message)
        else setFoundError(message)
      } finally {
        if (!controller.signal.aborted) {
          if (type === "lost") setIsLoadingLost(false)
          else setIsLoadingFound(false)
        }
      }
    }

    void load(lostItemsApiUrl, "lost")
    void load(inventoryApiUrl, "found")

    return () => controller.abort()
  }, [reloadKey])

  const showingLostItems = selectedType === "lost"
  const selectedPickupItem = selectedPickupItemId
    ? foundItems.find((item) => item.id === selectedPickupItemId)
    : undefined
  const selectedPickupItemUnavailable =
    selectedPickupItemId !== null &&
    !isLoadingFound &&
    !foundError &&
    (!selectedPickupItem || selectedPickupItem.inventory_status !== "available")
  const visibleItems = selectedPickupItemId
    ? selectedPickupItem?.inventory_status === "available"
      ? [selectedPickupItem]
      : []
    : showingLostItems
      ? lostItems
      : foundItems
  const isLoading = showingLostItems ? isLoadingLost : isLoadingFound
  const error = showingLostItems ? lostError : foundError
  const title = showingLostItems ? "Lost Items" : "Found Items"

  async function schedulePickup(item: ReportItem) {
    if (!pickupDraft) {
      onStartPickup(item.id)
      return
    }

    setSchedulingItemId(item.id)
    setAppointmentError(null)
    setAppointmentMessage(null)
    try {
      await createPickupAppointment(item.id, pickupDraft)
      setScheduledItemIds((current) => new Set(current).add(item.id))
      setAppointmentMessage(`Pickup scheduled for ${item.title}.`)
      onPickupScheduled()
    } catch (requestError) {
      setAppointmentError(
        requestError instanceof Error
          ? requestError.message
          : "Could not schedule pickup.",
      )
    } finally {
      setSchedulingItemId(null)
    }
  }

  return (
    <div className="w-full max-w-6xl space-y-6">
      <section className="rounded-3xl bg-gradient-to-br from-[#004f3a] via-[#006747] to-[#00a676] p-7 text-white shadow-xl shadow-emerald-950/10 sm:p-9">
        <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.16em] text-emerald-100 uppercase">
          Community reports
        </p>
        <h1 className="mt-2 font-['Outfit:Bold'] text-3xl leading-tight font-bold sm:text-4xl">
          Browse Item Reports
        </h1>
        <p className="mt-3 max-w-2xl font-['Figtree:Medium'] text-sm leading-6 font-medium text-white/85 sm:text-base">
          Browse active lost reports and items found across campus. Choose a
          section to view its latest reports.
        </p>
      </section>

      {(pickupDraft || selectedPickupItemId) && (
        <section className="pickup-selection-banner flex flex-col justify-between gap-4 rounded-2xl border border-emerald-200 bg-emerald-50 p-5 sm:flex-row sm:items-center">
          <div>
            <p className="pickup-selection-title font-semibold text-emerald-900">
              {pickupDraft ? "Pickup details ready" : "Pickup item selected"}
            </p>
            <p className="pickup-selection-copy mt-1 text-sm text-emerald-800">
              {pickupDraft ? (
                <>
                  {pickupDraft.name} ·{" "}
                  {new Date(
                    `${pickupDraft.pickupDate}T${pickupDraft.pickupTime}`,
                  ).toLocaleString()}{" "}
                  · {pickupDraft.pickupLocation}.{" "}
                  {selectedPickupItemId
                    ? "Your selected item is shown below."
                    : "Choose an available found item below."}
                </>
              ) : (
                <>
                  {selectedPickupItem?.title ?? "The item"} is selected. Enter
                  pickup details to continue.
                </>
              )}
            </p>
          </div>
          {selectedPickupItemId && (
            <button
              className="deselect-pickup-button shrink-0 rounded-lg border border-emerald-300 bg-white px-3 py-2 text-sm font-semibold text-emerald-900 transition-colors hover:bg-emerald-100"
              onClick={onClearPickupItem}
              type="button"
            >
              Deselect item
            </button>
          )}
        </section>
      )}
      {appointmentError && (
        <p
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          {appointmentError}
        </p>
      )}
      {bookmarkError && (
        <p
          className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
          role="alert"
        >
          {bookmarkError}
        </p>
      )}
      {appointmentMessage && (
        <p
          className="rounded-xl bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800"
          role="status"
        >
          {appointmentMessage}
        </p>
      )}

      <nav
        aria-label="Report type"
        className="grid gap-3 rounded-2xl border border-[#dce9e3] bg-white p-2 shadow-sm sm:grid-cols-3"
      >
        {[
          {
            id: "lost" as const,
            label: "Lost Items",
            count: lostItems.length,
            isLoading: isLoadingLost,
          },
          {
            id: "found" as const,
            label: "Found Items",
            count: foundItems.length,
            isLoading: isLoadingFound,
          },
          {
            id: "mine" as const,
            label: "My Reports",
            count: myReportCount ?? "–",
            isLoading: false,
          },
        ].map((option) => {
          const isSelected = selectedType === option.id

          return (
            <button
              aria-pressed={isSelected}
              className={`flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors sm:px-6 ${
                isSelected
                  ? "bg-[#006747] text-white shadow-sm"
                  : "text-[#334155] hover:bg-emerald-50"
              }`}
              key={option.id}
              onClick={() => setSelectedType(option.id)}
              disabled={
                selectedPickupItemId !== null && option.id !== "found"
              }
              type="button"
            >
              <span className="font-['Figtree:SemiBold'] text-sm font-semibold sm:text-base">
                {option.label}
              </span>
              <span
                className={`min-w-8 rounded-full px-2.5 py-1 text-center text-xs font-semibold ${
                  isSelected
                    ? "bg-white/15 text-white"
                    : "bg-[#f0f7f3] text-[#006747]"
                }`}
              >
                {option.isLoading ? "…" : option.count}
              </span>
            </button>
          )
        })}
      </nav>

      {selectedType === "mine" ? (
        <MyReports
          onOpenMap={onOpenMap}
          onChanged={() => setReloadKey((key) => key + 1)}
          onCountChange={setMyReportCount}
          onSchedulePickup={(report) => onStartPickup(report.id)}
        />
      ) : (
        <>
          {selectedPickupItemUnavailable ? (
            <p
              className="pickup-unavailable-message rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900"
              role="alert"
            >
              This item is no longer available for pickup. Return to My Reports
              to choose another available item.
            </p>
          ) : (
            <ReportSection
              onOpenMap={onOpenMap}
              description={
                showingLostItems
                  ? "Items people are looking to get back."
                  : "Items reported as found and added to Inventory."
              }
              error={error}
              hasPickupDraft={pickupDraft !== null}
              isLoading={isLoading}
              items={visibleItems}
              onSchedulePickup={showingLostItems ? undefined : schedulePickup}
              scheduledItemIds={scheduledItemIds}
              schedulingItemId={schedulingItemId}
              selectedPickupItemId={selectedPickupItemId}
              title={title}
              bookmarkIds={bookmarkIds}
              bookmarkBusyId={bookmarkBusyId}
              onToggleBookmark={toggleBookmark}
            />
          )}
        </>
      )}
    </div>
  )
}
