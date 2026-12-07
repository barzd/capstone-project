import { useEffect, useState } from "react"
import { API_BASE_URL } from "./api-base-url"
import { ItemPhoto } from "./PhotoField"
import ReportMapButton from "./ReportMapButton"

/**
 * Bookmark Item: reports a signed-in user saved to revisit later.
 * The API helpers here are also used by the Report List's Save buttons.
 */

const bookmarksApiUrl = `${API_BASE_URL}/api/bookmarks/`
const csrfApiUrl = `${API_BASE_URL}/api/auth/csrf/`

export type SavedBookmark = {
  id: string
  itemId: string
  title: string
  description: string
  category: string
  color: string
  location: string
  date: string
  status: "lost" | "found" | "returned"
  inventoryStatus: string
  photoUrl: string | null
  statusChanged: boolean
}

export class SignedOutError extends Error {
  constructor() {
    super("Sign in to save reports and see your saved items.")
    this.name = "SignedOutError"
  }
}

function parseBookmark(record: unknown): SavedBookmark {
  if (
    typeof record !== "object" ||
    record === null ||
    !("id" in record) ||
    !("item" in record) ||
    typeof record.item !== "object" ||
    record.item === null ||
    !("id" in record.item)
  ) {
    throw new Error("A saved item is missing its details.")
  }
  const item = record.item as Record<string, unknown>
  const text = (key: string) =>
    typeof item[key] === "string" ? (item[key] as string) : ""
  const status = text("status")
  return {
    id: String(record.id),
    itemId: String(item.id),
    title: text("title") || "Unnamed item",
    description: text("description"),
    category: text("category"),
    color: text("color"),
    location: text("location"),
    date: text("date"),
    status: status === "found" || status === "returned" ? status : "lost",
    inventoryStatus: text("inventory_status"),
    photoUrl: typeof item.photo_url === "string" ? item.photo_url : null,
    statusChanged: "status_changed" in record && record.status_changed === true,
  }
}

async function getCsrfToken(): Promise<string> {
  const response = await fetch(csrfApiUrl, { credentials: "include" })
  if (!response.ok) {
    throw new Error("Could not reach the server. Is the backend running?")
  }
  const payload = (await response.json()) as { csrfToken?: string }
  if (!payload.csrfToken) {
    throw new Error("The server did not return a CSRF token.")
  }
  return payload.csrfToken
}

async function failure(response: Response, fallback: string): Promise<Error> {
  if (response.status === 401 || response.status === 403) {
    return new SignedOutError()
  }
  const payload: unknown = await response.json().catch(() => null)
  if (typeof payload === "object" && payload !== null) {
    if ("detail" in payload && typeof payload.detail === "string") {
      return new Error(payload.detail)
    }
    for (const messages of Object.values(payload)) {
      if (Array.isArray(messages) && typeof messages[0] === "string") {
        return new Error(messages[0])
      }
    }
  }
  return new Error(`${fallback} (HTTP ${response.status}).`)
}

/** The signed-in user's bookmarks. Throws SignedOutError when signed out. */
export async function fetchBookmarks(
  signal?: AbortSignal,
): Promise<SavedBookmark[]> {
  const response = await fetch(bookmarksApiUrl, {
    headers: { Accept: "application/json" },
    credentials: "include",
    signal,
  })
  if (!response.ok) throw await failure(response, "Could not load saved items")
  const payload: unknown = await response.json()
  if (!Array.isArray(payload)) {
    throw new Error("The bookmarks API returned an unexpected response.")
  }
  return payload.map(parseBookmark)
}

export async function saveBookmark(itemId: string): Promise<SavedBookmark> {
  const csrfToken = await getCsrfToken()
  const response = await fetch(bookmarksApiUrl, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-CSRFToken": csrfToken,
    },
    credentials: "include",
    body: JSON.stringify({ item_id: itemId }),
  })
  if (!response.ok) throw await failure(response, "Could not save the report")
  return parseBookmark(await response.json())
}

export async function removeBookmark(bookmarkId: string): Promise<void> {
  const csrfToken = await getCsrfToken()
  const response = await fetch(
    `${bookmarksApiUrl}${encodeURIComponent(bookmarkId)}/`,
    {
      method: "DELETE",
      headers: { Accept: "application/json", "X-CSRFToken": csrfToken },
      credentials: "include",
    },
  )
  // 404: already removed (e.g. in another tab), which is what we wanted.
  if (!response.ok && response.status !== 404) {
    throw await failure(response, "Could not remove the saved item")
  }
}

function statusLabel(bookmark: SavedBookmark): {
  text: string
  className: string
} {
  if (bookmark.status === "returned") {
    return { text: "Resolved", className: "bg-slate-100 text-slate-700" }
  }
  if (bookmark.status === "found") {
    return bookmark.inventoryStatus === "available"
      ? {
          text: "Found · ready for pickup",
          className: "bg-emerald-100 text-emerald-800",
        }
      : { text: "Found", className: "bg-emerald-50 text-emerald-700" }
  }
  return { text: "Still missing", className: "bg-amber-50 text-amber-800" }
}

function formatDate(date: string): string {
  return date ? new Date(`${date}T00:00:00`).toLocaleDateString() : ""
}

export default function SavedItemsScreen({
  onBrowseReports,
  onOpenMap,
}: {
  onBrowseReports: () => void
  onOpenMap: (building: string) => void
}) {
  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [removingId, setRemovingId] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    const controller = new AbortController()
    fetchBookmarks(controller.signal)
      .then(setBookmarks)
      .catch((loadError: unknown) => {
        if (loadError instanceof Error && loadError.name === "AbortError") return
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load saved items.",
        )
      })
      .finally(() => {
        if (!controller.signal.aborted) setIsLoading(false)
      })
    return () => controller.abort()
  }, [])

  async function remove(bookmark: SavedBookmark) {
    setRemovingId(bookmark.id)
    setNotice(null)
    try {
      await removeBookmark(bookmark.id)
      setBookmarks((items) => items.filter((item) => item.id !== bookmark.id))
      setNotice(`Removed "${bookmark.title}" from your saved items.`)
    } catch (removeError) {
      setError(
        removeError instanceof Error
          ? removeError.message
          : "Could not remove the saved item.",
      )
    } finally {
      setRemovingId(null)
    }
  }

  const stats = [
    { value: bookmarks.length, label: "Saved reports" },
    {
      value: bookmarks.filter((item) => item.statusChanged).length,
      label: "Changed since you saved them",
    },
    {
      value: bookmarks.filter(
        (item) => item.status === "found" && item.inventoryStatus === "available",
      ).length,
      label: "Ready for pickup",
    },
  ]

  return (
    <div className="w-full max-w-6xl space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#005c42] to-[#16a34a] p-7 text-white shadow-xl shadow-slate-900/10 sm:p-9">
        <div className="absolute -top-16 -right-12 size-52 rounded-full border-[32px] border-white/10" />
        <div className="relative max-w-3xl">
          <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.16em] text-white/75 uppercase">
            Your collection
          </p>
          <h1 className="mt-2 font-['Outfit:Bold'] text-3xl leading-tight font-bold sm:text-4xl">
            Saved Items
          </h1>
          <p className="mt-3 font-['Figtree:Medium'] text-sm leading-6 font-medium text-white/85 sm:text-base">
            Keep reports you're watching in one place. Save one from the
            Report List and check back here to see when its status changes.
          </p>
        </div>
      </section>

      <section className="grid gap-4 sm:grid-cols-3">
        {stats.map((stat) => (
          <div
            className="rounded-2xl border border-[#dce9e3] bg-white p-5 shadow-sm"
            key={stat.label}
          >
            <p className="font-['Outfit:Bold'] text-2xl font-bold text-[#17212b]">
              {isLoading || error ? "—" : stat.value}
            </p>
            <p className="mt-1 font-['Figtree:Medium'] text-sm font-medium text-[#64748b]">
              {stat.label}
            </p>
          </div>
        ))}
      </section>

      {notice && (
        <p
          className="rounded-xl bg-emerald-50 px-4 py-3 text-sm text-[#006747]"
          role="status"
        >
          {notice}
        </p>
      )}

      <section className="overflow-hidden rounded-3xl border border-[#dce9e3] bg-white shadow-sm">
        <div className="flex flex-col justify-between gap-3 border-b border-[#dce9e3] p-6 sm:flex-row sm:items-center sm:p-8">
          <div>
            <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.14em] text-[#006747] uppercase">
              Saved for later
            </p>
            <h2 className="mt-2 font-['Outfit:Bold'] text-2xl font-bold text-[#17212b]">
              Your saved reports
            </h2>
          </div>
          <button
            className="w-fit rounded-xl border border-[#006747] px-4 py-2 text-sm font-semibold text-[#006747] hover:bg-emerald-50"
            onClick={onBrowseReports}
            type="button"
          >
            Browse reports
          </button>
        </div>

        {error ? (
          <p className="px-6 py-10 text-center text-sm text-red-700" role="alert">
            {error}
          </p>
        ) : isLoading ? (
          <p className="px-6 py-10 text-center text-sm text-[#64748b]">
            Loading your saved items…
          </p>
        ) : bookmarks.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-[#64748b]">
            You haven't saved any reports yet. Use the Save button on a report
            in the Report List to keep it here.
          </p>
        ) : (
          <ul className="divide-y divide-[#e8efeb]">
            {bookmarks.map((bookmark) => {
              const label = statusLabel(bookmark)
              return (
                <li
                  className="grid gap-3 px-6 py-5 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-start sm:px-8"
                  key={bookmark.id}
                >
                  <div className="flex min-w-0 gap-4">
                    <ItemPhoto title={bookmark.title} url={bookmark.photoUrl} />
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="font-['Figtree:SemiBold'] font-semibold text-[#17212b]">
                          {bookmark.title}
                        </h3>
                        <span
                          className={`rounded-full px-2.5 py-1 text-xs font-semibold ${label.className}`}
                        >
                          {label.text}
                        </span>
                        {bookmark.statusChanged && (
                          <span className="rounded-full bg-sky-50 px-2.5 py-1 text-xs font-semibold text-sky-800">
                            Updated since you saved it
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-sm text-[#64748b]">
                        {[
                          bookmark.category,
                          bookmark.color,
                          bookmark.location,
                          formatDate(bookmark.date),
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                      <ReportMapButton location={bookmark.location} onOpen={onOpenMap} />
                      {bookmark.description && (
                        <p className="mt-2 whitespace-pre-wrap text-sm text-[#334155]">
                          {bookmark.description}
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    className="w-fit rounded-xl border border-[#cbd8d2] px-4 py-2 text-sm font-semibold text-[#334155] hover:bg-emerald-50 disabled:opacity-50"
                    disabled={removingId !== null}
                    onClick={() => remove(bookmark)}
                    type="button"
                  >
                    {removingId === bookmark.id ? "Removing…" : "Remove"}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}
