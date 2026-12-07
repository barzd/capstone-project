import { API_BASE_URL } from "./api-base-url"
import { useEffect, useState } from "react"
import { ItemPhoto } from "./PhotoField"
import ItemQRCode from "./ItemQRCode"
import InventoryLabel from "./InventoryLabel"
import { useConfirmation } from "./ConfirmationDialog"
import CheckoutLog from "./CheckoutLog"
import PickupAppointmentLog from "./PickupAppointmentLog"

const imgPackageCheck = `${import.meta.env.BASE_URL}assets/c05e7.svg`

const inventoryApiUrl = `${API_BASE_URL}/api/inventory/`
const staffInventoryApiUrl = `${inventoryApiUrl}staff/`
const lostItemsApiUrl = `${API_BASE_URL}/api/lost-items/`

const inventoryReturnPath = `/inventory-return/?origin=${encodeURIComponent(window.location.origin)}`
const adminLoginUrl = `${API_BASE_URL}/admin/login/?next=${encodeURIComponent(inventoryReturnPath)}`

type InventoryItem = {
  id: string
  title: string
  description: string
  location: string
  date: string
  storage_location: string
  photo_url: string | null
}

type SortOption = "alphabetical" | "date" | "id" | "location"
type DateSortOrder = "newest" | "oldest"

const sortOptions: { id: SortOption; label: string }[] = [
  { id: "alphabetical", label: "Alphabetical Order" },
  { id: "date", label: "By Date" },
  { id: "id", label: "By ID" },
  { id: "location", label: "By location" },
]

function sortItems(
  items: InventoryItem[],
  selectedOptions: Set<SortOption>,
  dateSortOrder: DateSortOrder,
): InventoryItem[] {
  if (selectedOptions.size === 0) return items

  return [...items].sort((a, b) => {
    for (const { id } of sortOptions) {
      if (!selectedOptions.has(id)) continue

      const comparison =
        id === "alphabetical"
          ? a.title.localeCompare(b.title)
          : id === "date"
            ? dateSortOrder === "newest"
              ? b.date.localeCompare(a.date)
              : a.date.localeCompare(b.date)
            : id === "id"
              ? a.id.localeCompare(b.id)
              : a.location.localeCompare(b.location)

      if (comparison !== 0) return comparison
    }

    return 0
  })
}

function searchItems(items: InventoryItem[], query: string): InventoryItem[] {
  const searchTerm = query.trim().toLocaleLowerCase()
  if (!searchTerm) return items

  return items.filter((item) =>
    [
      item.title,
      item.description,
      item.location,
      item.date,
      item.id,
      item.storage_location,
    ].some((value) => value.toLocaleLowerCase().includes(searchTerm)),
  )
}

function SortMenu({
  selectedOptions,
  onChange,
  dateSortOrder,
  onDateSortOrderChange,
}: {
  selectedOptions: Set<SortOption>
  onChange: (option: SortOption, isSelected: boolean) => void
  dateSortOrder: DateSortOrder
  onDateSortOrderChange: (order: DateSortOrder) => void
}) {
  return (
    <details className="staff-sort-menu relative">
      <summary className="staff-sort-trigger flex min-h-10 cursor-pointer list-none items-center gap-2 rounded-xl border border-[#dce9e3] bg-white px-3 py-2 text-sm font-semibold text-[#334155] transition-colors hover:bg-emerald-50">
        Sort by
        <span aria-hidden="true" className="text-xs">
          ▾
        </span>
      </summary>
      <fieldset className="staff-sort-options absolute top-full right-0 z-10 mt-2 w-56 space-y-1 rounded-xl border border-[#dce9e3] bg-white p-3 shadow-lg">
        <legend className="px-1 text-xs font-semibold tracking-wide text-[#64748b] uppercase">
          Sort options
        </legend>
        {sortOptions.map(({ id, label }) => (
          <div key={id}>
            <label className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-2 text-sm text-[#334155] hover:bg-emerald-50">
              <input
                checked={selectedOptions.has(id)}
                className="accent-[#006747]"
                onChange={(event) => onChange(id, event.currentTarget.checked)}
                type="checkbox"
              />
              {label}
            </label>
            {id === "date" && (
              <label className="ml-7 flex flex-col gap-1 px-2 pb-2 text-xs text-[#64748b]">
                Date order
                <select
                  aria-label="Date order"
                  className="date-sort-select rounded-lg border border-[#dce9e3] bg-white px-2 py-1.5 text-sm text-[#334155]"
                  onChange={(event) =>
                    onDateSortOrderChange(
                      event.currentTarget.value === "oldest"
                        ? "oldest"
                        : "newest",
                    )
                  }
                  value={dateSortOrder}
                >
                  <option value="newest">Newest first</option>
                  <option value="oldest">Oldest first</option>
                </select>
              </label>
            )}
          </div>
        ))}
        <p className="px-2 pt-1 text-xs text-[#64748b]">
          Checked options apply in the order shown.
        </p>
      </fieldset>
    </details>
  )
}

function optionalText(value: unknown, field: string): string {
  if (value === undefined || value === null) return ""
  if (typeof value !== "string") {
    throw new Error(`Inventory item has an invalid ${field} value.`)
  }
  return value
}

function parseInventoryItems(payload: unknown): InventoryItem[] {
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
    throw new Error("The inventory API returned an unexpected response.")
  }

  return records.map((record) => {
    if (
      typeof record !== "object" ||
      record === null ||
      !("id" in record) ||
      !("title" in record) ||
      typeof record.title !== "string"
    ) {
      throw new Error("An inventory item is missing its ID or name.")
    }

    return {
      id: String(record.id),
      title: record.title,
      description: optionalText(
        "description" in record ? record.description : undefined,
        "description",
      ),
      location: optionalText(
        "location" in record ? record.location : undefined,
        "location",
      ),
      date: optionalText("date" in record ? record.date : undefined, "date"),
      storage_location: optionalText(
        "storage_location" in record ? record.storage_location : undefined,
        "storage location",
      ),
      photo_url:
        "photo_url" in record && typeof record.photo_url === "string"
          ? record.photo_url
          : null,
    }
  })
}

function getCsrfToken(): string | null {
  const cookie = document.cookie
    .split("; ")
    .find((entry) => entry.startsWith("csrftoken="))
  return cookie ? cookie.slice("csrftoken=".length) : null
}

function InventoryScreen({ initialItemId }: { initialItemId?: string } = {}) {
  const confirm = useConfirmation()
  const [selectedTab, setSelectedTab] =
    useState<"requests" | "found" | "checkouts" | "appointments">(initialItemId ? "found" : "requests")
  const [checkoutCount, setCheckoutCount] = useState<number | null>(null)
  const [appointmentCount, setAppointmentCount] = useState<number | null>(null)
  const [items, setItems] = useState<InventoryItem[]>([])
  const [selectedItemId, setSelectedItemId] = useState<string | null>(initialItemId ?? null)
  const [lostItems, setLostItems] = useState<InventoryItem[]>([])
  const [selectedSortOptions, setSelectedSortOptions] =
    useState<Set<SortOption>>(() => new Set())
  const [dateSortOrder, setDateSortOrder] = useState<DateSortOrder>("newest")
  const [searchQuery, setSearchQuery] = useState("")

  const [isLoading, setIsLoading] = useState(true)
  const [isLoadingLostItems, setIsLoadingLostItems] = useState(true)

  const [error, setError] = useState<string | null>(null)
  const [lostItemsError, setLostItemsError] = useState<string | null>(null)

  const [needsSuperuserLogin, setNeedsSuperuserLogin] = useState(false)

  const [deletingItemId, setDeletingItemId] = useState<string | null>(null)
  const [deletingLostItemId, setDeletingLostItemId] = useState<string | null>(
    null,
  )
  const [resolvingItemId, setResolvingItemId] = useState<string | null>(null)

  const [deleteError, setDeleteError] = useState<string | null>(null)
  const [deleteLostItemError, setDeleteLostItemError] = useState<string | null>(
    null,
  )
  const [resolveError, setResolveError] = useState<string | null>(null)

  const sortedItems = searchItems(
    sortItems(items, selectedSortOptions, dateSortOrder),
    searchQuery,
  )
  const sortedLostItems = searchItems(
    sortItems(lostItems, selectedSortOptions, dateSortOrder),
    searchQuery,
  )
  const selectedItem = items.find((item) => item.id === selectedItemId) ?? null

  function removePickedUpItem(itemId: string) {
    setItems((currentItems) =>
      currentItems.filter((item) => item.id !== itemId),
    )
    setSelectedItemId((currentId) => (currentId === itemId ? null : currentId))
  }

  function updateSortOption(option: SortOption, isSelected: boolean) {
    setSelectedSortOptions((currentOptions) => {
      const nextOptions = new Set(currentOptions)
      if (isSelected) nextOptions.add(option)
      else nextOptions.delete(option)
      return nextOptions
    })
  }

  useEffect(() => {
    const controller = new AbortController()

    async function loadInventory() {
      try {
        const response = await fetch(staffInventoryApiUrl, {
          headers: { Accept: "application/json" },
          credentials: "include",
          signal: controller.signal,
        })

        if (response.status === 401 || response.status === 403) {
          setNeedsSuperuserLogin(true)
          return
        }

        if (!response.ok) {
          throw new Error(`Could not load inventory (HTTP ${response.status}).`)
        }

        const data: unknown = await response.json()
        setItems(parseInventoryItems(data))
      } catch (loadError) {
        if (loadError instanceof Error && loadError.name === "AbortError") {
          return
        }

        setError(
          loadError instanceof Error
            ? loadError.message
            : "An unexpected error occurred while loading inventory.",
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoading(false)
        }
      }
    }

    async function loadLostItems() {
      try {
        const response = await fetch(`${lostItemsApiUrl}staff/`, {
          headers: { Accept: "application/json" },
          credentials: "include",
          signal: controller.signal,
        })
        if (response.status === 401 || response.status === 403) {
          setLostItems([])
          setNeedsSuperuserLogin(true)
          return
        }
        if (!response.ok) {
          throw new Error(
            `Could not load lost items (HTTP ${response.status}).`,
          )
        }
        setLostItems(parseInventoryItems(await response.json()))
      } catch (loadError) {
        if (loadError instanceof Error && loadError.name === "AbortError") {
          return
        }
        setLostItemsError(
          loadError instanceof Error
            ? loadError.message
            : "An unexpected error occurred while loading lost items.",
        )
      } finally {
        if (!controller.signal.aborted) {
          setIsLoadingLostItems(false)
        }
      }
    }

    loadInventory()
    loadLostItems()

    return () => controller.abort()
  }, [])

  async function resolveLostItem(item: InventoryItem) {
    const csrfToken = getCsrfToken()
    if (!csrfToken) {
      setResolveError(
        "Could not verify this request. Refresh the page and try again.",
      )
      return
    }

    setResolvingItemId(item.id)
    setResolveError(null)

    try {
      const response = await fetch(
        `${lostItemsApiUrl}${encodeURIComponent(item.id)}/resolve/`,
        {
          method: "POST",
          headers: {
            Accept: "application/json",
            "X-CSRFToken": csrfToken,
          },
          credentials: "include",
        },
      )

      if (
        response.status === 403 &&
        response.headers.get("content-type")?.includes("text/html")
      ) {
        throw new Error(
          "Django rejected the request's CSRF origin. Restart the backend server, refresh this page, and try again.",
        )
      }
      if (response.status === 401 || response.status === 403) {
        setNeedsSuperuserLogin(true)
        throw new Error(
          "Sign in with a Django superuser account to resolve lost items.",
        )
      }
      if (!response.ok) {
        throw new Error(`Could not resolve the item (HTTP ${response.status}).`)
      }

      const updatedItem = parseInventoryItems([await response.json()])[0]
      setLostItems((currentItems) =>
        currentItems.filter((currentItem) => currentItem.id !== item.id),
      )
      setItems((currentItems) =>
        currentItems.some((currentItem) => currentItem.id === updatedItem.id)
          ? currentItems
          : [updatedItem, ...currentItems],
      )
    } catch (requestError) {
      setResolveError(
        requestError instanceof Error
          ? requestError.message
          : "An unexpected error occurred while resolving the item.",
      )
    } finally {
      setResolvingItemId(null)
    }
  }

  async function deleteLostItem(item: InventoryItem) {
    if (
      !(await confirm({
        title: "Delete lost report?",
        message: `The report for "${item.title}" will be permanently deleted.`,
        confirmLabel: "Delete report",
        destructive: true,
      }))
    ) {
      return
    }

    const csrfToken = getCsrfToken()
    if (!csrfToken) {
      setDeleteLostItemError(
        "Could not verify this delete request. Refresh the page and try again.",
      )
      return
    }

    setDeletingLostItemId(item.id)
    setDeleteLostItemError(null)

    try {
      const response = await fetch(
        `${lostItemsApiUrl}${encodeURIComponent(item.id)}/`,
        {
          method: "DELETE",
          headers: {
            Accept: "application/json",
            "X-CSRFToken": csrfToken,
          },
          credentials: "include",
        },
      )

      if (
        response.status === 403 &&
        response.headers.get("content-type")?.includes("text/html")
      ) {
        throw new Error(
          "Django rejected the request's CSRF origin. Restart the backend server, refresh this page, and try again.",
        )
      }
      if (response.status === 401 || response.status === 403) {
        setNeedsSuperuserLogin(true)
        throw new Error(
          "Your account cannot delete this report. Sign in with a Django superuser account to remove any report.",
        )
      }
      if (!response.ok) {
        throw new Error(
          `Could not delete the report (HTTP ${response.status}).`,
        )
      }

      setLostItems((currentItems) =>
        currentItems.filter((currentItem) => currentItem.id !== item.id),
      )
    } catch (requestError) {
      setDeleteLostItemError(
        requestError instanceof Error
          ? requestError.message
          : "An unexpected error occurred while deleting the report.",
      )
    } finally {
      setDeletingLostItemId(null)
    }
  }

  async function deleteItem(item: InventoryItem) {
    if (
      !(await confirm({
        title: "Delete inventory item?",
        message: `"${item.title}" will be permanently removed from inventory.`,
        confirmLabel: "Delete item",
        destructive: true,
      }))
    ) {
      return
    }

    const csrfToken = getCsrfToken()
    if (!csrfToken) {
      setDeleteError(
        "Could not verify this delete request. Refresh the page and try again.",
      )
      return
    }

    setDeletingItemId(item.id)
    setDeleteError(null)

    try {
      const response = await fetch(
        `${inventoryApiUrl}${encodeURIComponent(item.id)}/`,
        {
          method: "DELETE",
          headers: {
            Accept: "application/json",
            "X-CSRFToken": csrfToken,
          },
          credentials: "include",
        },
      )

      if (
        response.status === 403 &&
        response.headers.get("content-type")?.includes("text/html")
      ) {
        throw new Error(
          "Django rejected the request's CSRF origin. Restart the backend server, refresh this page, and try again.",
        )
      }
      if (response.status === 401 || response.status === 403) {
        setNeedsSuperuserLogin(true)
        throw new Error(
          "Your superuser session is missing or expired. Sign in again and retry.",
        )
      }
      if (!response.ok) {
        throw new Error(`Could not delete the item (HTTP ${response.status}).`)
      }

      setItems((currentItems) =>
        currentItems.filter((currentItem) => currentItem.id !== item.id),
      )
      setSelectedItemId((currentId) =>
        currentId === item.id ? null : currentId,
      )
    } catch (requestError) {
      setDeleteError(
        requestError instanceof Error
          ? requestError.message
          : "An unexpected error occurred while deleting the item.",
      )
    } finally {
      setDeletingItemId(null)
    }
  }

  if (isLoading || needsSuperuserLogin) {
    return (
      <p className="rounded-3xl border border-[#dce9e3] bg-white p-6 text-sm text-[#334155]" role="status">
        {needsSuperuserLogin ? (
          <>
            Staff inventory requires a Django superuser account.{" "}
            <a className="font-semibold underline" href={adminLoginUrl}>
              Sign in to Django admin
            </a>
          </>
        ) : (
          "Checking access to staff inventory…"
        )}
      </p>
    )
  }

  return (
    <div className="w-full max-w-6xl space-y-6">
      <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#004f3a] via-[#006747] to-[#00a676] p-7 text-white shadow-xl shadow-emerald-950/10 sm:p-9">
        <div className="absolute -top-16 -right-12 size-52 rounded-full border-[32px] border-white/10" />
        <div className="relative flex flex-col gap-6 sm:flex-row sm:items-center">
          <span className="flex size-16 shrink-0 items-center justify-center rounded-2xl bg-white/15 backdrop-blur-sm">
            <img
              alt=""
              className="size-8 brightness-0 invert"
              src={imgPackageCheck}
            />
          </span>
          <div>
            <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.16em] text-emerald-100 uppercase">
              Staff inventory
            </p>
            <h1 className="mt-2 font-['Outfit:Bold'] text-3xl leading-tight font-bold sm:text-4xl">
              Stored items
            </h1>
            <p className="mt-3 max-w-3xl font-['Figtree:Medium'] text-sm leading-6 font-medium text-white/85 sm:text-base">
              Review found items and their storage locations.
            </p>
          </div>
        </div>
      </section>

      <nav
        aria-label="Inventory section"
        className="grid grid-cols-2 gap-3 rounded-2xl border border-[#dce9e3] bg-white p-2 shadow-sm sm:grid-cols-4"
      >
        {[
          {
            id: "found" as const,
            label: "Found Items",
            count: items.length,
            isLoading: false,
          },
          {
            id: "requests" as const,
            label: "Item Requests",
            count: lostItems.length,
            isLoading: isLoadingLostItems,
          },
          {
            id: "checkouts" as const,
            label: "Checkouts",
            count: checkoutCount ?? "—",
            isLoading: false,
          },
          {
            id: "appointments" as const,
            label: "Pickup Appointments",
            count: appointmentCount ?? "—",
            isLoading: false,
          },
        ].map((tab) => {
          const isSelected = selectedTab === tab.id

          return (
            <button
              aria-pressed={isSelected}
              className={`flex min-h-14 cursor-pointer items-center justify-between gap-3 rounded-xl px-4 py-3 text-left transition-colors sm:px-6 ${
                isSelected
                  ? "bg-[#006747] text-white shadow-sm"
                  : "text-[#334155] hover:bg-emerald-50"
              }`}
              key={tab.id}
              onClick={() => setSelectedTab(tab.id)}
              type="button"
            >
              <span className="font-['Figtree:SemiBold'] text-sm font-semibold sm:text-base">
                {tab.label}
              </span>
              <span
                className={`min-w-8 rounded-full px-2.5 py-1 text-center text-xs font-semibold ${
                  isSelected
                    ? "bg-white/15 text-white"
                    : "bg-[#f0f7f3] text-[#006747]"
                }`}
              >
                {tab.isLoading ? "…" : tab.count}
              </span>
            </button>
          )
        })}
      </nav>

      {selectedTab === "checkouts" ? (
        <CheckoutLog onCountChange={setCheckoutCount} />
      ) : selectedTab === "appointments" ? (
        <PickupAppointmentLog
          onCountChange={setAppointmentCount}
          onItemPickedUp={removePickedUpItem}
        />
      ) : selectedTab === "requests" ? (
        <section className="overflow-hidden rounded-3xl border border-[#dce9e3] bg-white shadow-sm">
          <div className="flex flex-col justify-between gap-4 border-b border-[#dce9e3] p-6 sm:flex-row sm:items-center sm:p-8">
            <div>
              <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.14em] text-[#006747] uppercase">
                Staff requests
              </p>
              <h2 className="mt-2 font-['Outfit:Bold'] text-2xl font-bold text-[#17212b]">
                Item Requests
              </h2>
              <p className="mt-1 text-sm text-[#64748b]">
                Mark a recovered request as resolved to move it into found
                inventory.
              </p>
            </div>
            <div className="flex flex-col gap-3 sm:items-end">
              <div className="flex items-center gap-3">
                <span className="w-fit rounded-full bg-amber-50 px-3 py-1.5 font-['Figtree:SemiBold'] text-xs font-semibold text-amber-800">
                  {isLoadingLostItems
                    ? "Loading…"
                    : searchQuery.trim()
                      ? `${sortedLostItems.length} of ${lostItems.length} open reports`
                      : `${lostItems.length} open reports`}
                </span>
                <SortMenu
                  dateSortOrder={dateSortOrder}
                  onDateSortOrderChange={setDateSortOrder}
                  onChange={updateSortOption}
                  selectedOptions={selectedSortOptions}
                />
              </div>
              <label className="block w-full sm:w-64">
                <span className="sr-only">Search item requests</span>
                <input
                  className="staff-search-input min-h-10 w-full rounded-xl border border-[#dce9e3] bg-white px-3 py-2 text-sm text-[#334155] outline-none transition-colors placeholder:text-[#64748b] focus:border-[#006747] focus:ring-2 focus:ring-emerald-100"
                  onChange={(event) =>
                    setSearchQuery(event.currentTarget.value)
                  }
                  placeholder="Search item requests…"
                  type="search"
                  value={searchQuery}
                />
              </label>
            </div>
          </div>

          {resolveError && (
            <p className="px-6 pt-5 text-sm text-red-700" role="alert">
              {resolveError}
            </p>
          )}
          {deleteLostItemError && (
            <p
              className="delete-report-error px-6 pt-5 text-sm text-red-700"
              role="alert"
            >
              {deleteLostItemError}
            </p>
          )}
          {lostItemsError ? (
            <p
              className="px-6 py-10 text-center text-sm text-red-700"
              role="alert"
            >
              {lostItemsError}
            </p>
          ) : isLoadingLostItems ? (
            <p className="px-6 py-10 text-center text-sm text-[#64748b]">
              Loading lost reports…
            </p>
          ) : lostItems.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-[#64748b]">
              There are no lost reports to resolve.
            </p>
          ) : sortedLostItems.length === 0 ? (
            <p className="px-6 py-10 text-center text-sm text-[#64748b]">
              No item requests match “{searchQuery.trim()}”.
            </p>
          ) : (
            <ul className="divide-y divide-[#e8efeb]">
              {sortedLostItems.map((item) => (
                <li
                  className="flex flex-col justify-between gap-4 px-6 py-5 sm:flex-row sm:items-center sm:px-8"
                  key={item.id}
                >
                  <div className="flex min-w-0 gap-4">
                    <ItemPhoto title={item.title} url={item.photo_url} />
                    <div className="min-w-0">
                      <p className="font-['Figtree:SemiBold'] font-semibold text-[#17212b]">
                        {item.title}
                      </p>
                      <p className="mt-1 text-sm text-[#64748b]">
                        {[item.location, item.date && `Lost ${item.date}`]
                          .filter(Boolean)
                          .join(" · ") || "No location or date provided"}
                      </p>
                      {item.description && (
                        <p className="mt-1 whitespace-pre-wrap text-sm text-[#64748b]">
                          {item.description}
                        </p>
                      )}
                      <code className="mt-2 inline-block max-w-full break-all rounded-md border border-[#dce3e0] bg-[#f8faf9] px-2 py-1 font-mono text-xs text-[#334155]">
                        {item.id}
                      </code>
                    </div>
                  </div>
                  <div className="flex shrink-0 flex-wrap gap-2">
                    <button
                      className="delete-report-button rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 font-['Figtree:SemiBold'] text-sm font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={
                        resolvingItemId !== null || deletingLostItemId !== null
                      }
                      onClick={() => deleteLostItem(item)}
                      type="button"
                    >
                      {deletingLostItemId === item.id
                        ? "Deleting…"
                        : "Delete report"}
                    </button>
                    <button
                      className="rounded-xl bg-[#006747] px-4 py-2.5 font-['Figtree:SemiBold'] text-sm font-semibold text-white transition-colors hover:bg-[#00523a] disabled:cursor-not-allowed disabled:opacity-50"
                      disabled={
                        resolvingItemId !== null || deletingLostItemId !== null
                      }
                      onClick={() => resolveLostItem(item)}
                      type="button"
                    >
                      {resolvingItemId === item.id
                        ? "Resolving…"
                        : "Resolve & Add to Inventory"}
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : (
        <section className="overflow-hidden rounded-3xl border border-[#dce9e3] bg-white shadow-sm">
          <div className="flex flex-col justify-between gap-4 border-b border-[#dce9e3] p-6 sm:flex-row sm:items-center sm:p-8">
            <div>
              <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.14em] text-[#006747] uppercase">
                Inventory list
              </p>
              <h2 className="mt-2 font-['Outfit:Bold'] text-2xl font-bold text-[#17212b]">
                Found items
              </h2>
            </div>
            <div className="flex flex-col gap-3 sm:items-end">
              <div className="flex items-center gap-3">
                <span className="w-fit rounded-full bg-emerald-50 px-3 py-1.5 font-['Figtree:SemiBold'] text-xs font-semibold text-[#006747]">
                  {isLoading
                    ? "Loading…"
                    : searchQuery.trim()
                      ? `${sortedItems.length} of ${items.length} items`
                      : `${items.length} items`}
                </span>
                <SortMenu
                  dateSortOrder={dateSortOrder}
                  onDateSortOrderChange={setDateSortOrder}
                  onChange={updateSortOption}
                  selectedOptions={selectedSortOptions}
                />
              </div>
              <label className="block w-full sm:w-64">
                <span className="sr-only">Search found items</span>
                <input
                  className="staff-search-input min-h-10 w-full rounded-xl border border-[#dce9e3] bg-white px-3 py-2 text-sm text-[#334155] outline-none transition-colors placeholder:text-[#64748b] focus:border-[#006747] focus:ring-2 focus:ring-emerald-100"
                  onChange={(event) =>
                    setSearchQuery(event.currentTarget.value)
                  }
                  placeholder="Search found items…"
                  type="search"
                  value={searchQuery}
                />
              </label>
            </div>
          </div>

          {selectedItem && (
            <section
              aria-label={`Found item report for ${selectedItem.title}`}
              className="flex flex-col justify-between gap-5 border-b border-[#dce9e3] bg-[#f8faf9] p-6 sm:flex-row sm:items-start sm:p-8"
              id="selected-item-qr"
            >
              <div className="flex min-w-0 gap-4">
                <ItemPhoto
                  className="size-16"
                  title={selectedItem.title}
                  url={selectedItem.photo_url}
                />
                <div className="min-w-0">
                  <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.12em] text-[#006747] uppercase">
                    Selected found-item report
                  </p>
                  <h3 className="mt-1 font-['Outfit:Bold'] text-xl font-bold text-[#17212b]">
                    {selectedItem.title}
                  </h3>
                  <p className="mt-1 text-sm text-[#64748b]">
                    {[
                      selectedItem.location,
                      selectedItem.date
                        ? new Date(
                            `${selectedItem.date}T00:00:00`,
                          ).toLocaleDateString()
                        : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </p>
                  {selectedItem.description && (
                    <p className="mt-2 whitespace-pre-wrap text-sm text-[#334155]">
                      {selectedItem.description}
                    </p>
                  )}
                  {selectedItem.storage_location && (
                    <p className="mt-2 text-sm text-[#334155]">
                      Storage: {selectedItem.storage_location}
                    </p>
                  )}
                  <code className="mt-2 inline-block break-all rounded-md border border-[#dce3e0] bg-white px-2 py-1 font-mono text-xs text-[#334155]">
                    {selectedItem.id}
                  </code>
                </div>
              </div>
              <div className="flex shrink-0 flex-col items-center gap-3">
                <ItemQRCode
                  itemId={selectedItem.id}
                  size={176}
                  title={selectedItem.title}
                />
                <InventoryLabel id={selectedItem.id} title={selectedItem.title} />
                <button
                  className="rounded-lg border border-[#cbd8d2] bg-white px-3 py-1.5 text-sm font-semibold text-[#334155] hover:bg-emerald-50"
                  onClick={() => setSelectedItemId(null)}
                  type="button"
                >
                  Close report
                </button>
              </div>
            </section>
          )}

          {selectedItemId && selectedItemId === initialItemId && !selectedItem && !isLoading && !error && (
            <p className="border-b border-[#dce9e3] px-6 py-4 text-sm text-[#475569]" role="status">
              No found inventory record matches this label.
            </p>
          )}

          {error ? (
            <div className="px-6 py-12 text-center" role="alert">
              <p className="font-['Outfit:Bold'] text-xl font-bold text-[#17212b]">
                Inventory unavailable
              </p>
              <p className="mt-2 font-['Figtree:Medium'] text-sm leading-6 font-medium text-[#64748b]">
                {error}
              </p>
            </div>
          ) : items.length === 0 ? (
            <div className="px-6 py-16 text-center">
              <p className="font-['Outfit:Bold'] text-xl font-bold text-[#17212b]">
                No found items yet
              </p>
              <p className="mt-2 font-['Figtree:Medium'] text-sm leading-6 font-medium text-[#64748b]">
                Found items will appear here when they are added.
              </p>
            </div>
          ) : sortedItems.length === 0 ? (
            <p className="px-6 py-16 text-center text-sm text-[#64748b]">
              No found items match “{searchQuery.trim()}”.
            </p>
          ) : (
            <div className="overflow-x-auto">
              {deleteError && (
                <p className="px-6 py-3 text-sm text-red-700" role="alert">
                  {deleteError}
                </p>
              )}
              <table className="w-full min-w-[900px] text-left">
                <thead className="bg-[#f8faf9] font-['Figtree:Bold'] text-[11px] font-bold tracking-[0.08em] text-[#64748b] uppercase">
                  <tr>
                    <th className="px-6 py-3">Item</th>
                    <th className="px-6 py-3">Description</th>
                    <th className="px-6 py-3">Location found</th>
                    <th className="px-6 py-3">Date found</th>
                    <th className="px-6 py-3">Storage location</th>
                    <th className="px-6 py-3">Item ID</th>
                    <th className="px-6 py-3">
                      <span className="sr-only">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#e8efeb]">
                  {sortedItems.map((item) => (
                    <tr
                      className="align-top text-sm text-[#334155]"
                      key={item.id}
                    >
                      <td className="px-6 py-4 font-semibold text-[#17212b]">
                        <div className="flex items-center gap-3">
                          <ItemPhoto
                            className="size-12"
                            title={item.title}
                            url={item.photo_url}
                          />
                          <button
                            aria-controls="selected-item-qr"
                            aria-expanded={selectedItemId === item.id}
                            aria-label={`View report and QR code for ${item.title}`}
                            className="cursor-pointer text-left hover:text-[#006747] hover:underline"
                            onClick={() =>
                              setSelectedItemId((currentId) =>
                                currentId === item.id ? null : item.id,
                              )
                            }
                            type="button"
                          >
                            {item.title}
                          </button>
                        </div>
                      </td>
                      <td className="max-w-sm whitespace-pre-wrap px-6 py-4">
                        {item.description || "—"}
                      </td>
                      <td className="px-6 py-4">{item.location || "—"}</td>
                      <td className="px-6 py-4">
                        {item.date
                          ? new Date(
                              `${item.date}T00:00:00`,
                            ).toLocaleDateString()
                          : "—"}
                      </td>
                      <td className="px-6 py-4">
                        {item.storage_location || "—"}
                      </td>
                      <td className="px-6 py-4">
                        <code className="inventory-item-id inline-block max-w-[190px] break-all rounded-md border border-[#dce3e0] bg-[#f8faf9] px-2.5 py-1.5 font-mono text-xs text-[#334155]">
                          {item.id}
                        </code>
                      </td>
                      <td className="px-6 py-4 text-right">
                        <button
                            className="delete-item-button rounded-lg border border-red-200 bg-red-50 px-3 py-1.5 font-semibold text-red-700 transition-colors hover:bg-red-100 disabled:cursor-not-allowed disabled:opacity-50"
                          disabled={deletingItemId !== null}
                          onClick={() => deleteItem(item)}
                          type="button"
                        >
                          {deletingItemId === item.id
                            ? "Deleting…"
                            : "Delete"}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      )}
    </div>
  )
}

export default InventoryScreen
