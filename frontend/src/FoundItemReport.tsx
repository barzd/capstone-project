import { API_BASE_URL } from "./api-base-url"
import { useEffect, useState, type FormEvent } from "react"
import PhotoField from "./PhotoField"
import ChoiceField, {
  LocationDetailsField,
  readChoice,
  readLocation,
} from "./ChoiceField"
import {
  CAMPUS_LOCATIONS,
  ITEM_CATEGORIES,
  ITEM_COLORS,
  STORAGE_LOCATIONS,
} from "./reportOptions"

const inventoryApiUrl = `${API_BASE_URL}/api/inventory/`
const lostItemsApiUrl = `${API_BASE_URL}/api/lost-items/`
const csrfApiUrl = `${API_BASE_URL}/api/auth/csrf/`

type LostItemOption = {
  id: string
  title: string
  description: string
  category: string
  color: string
  date: string
  location: string
}

function parseLostItems(payload: unknown): LostItemOption[] {
  const records = Array.isArray(payload)
    ? payload
    : typeof payload === "object" &&
        payload !== null &&
        "results" in payload &&
        Array.isArray(payload.results)
      ? payload.results
      : null

  if (!records) {
    throw new Error("The Lost Items API returned an unexpected response.")
  }

  return records.map((record) => {
    if (
      typeof record !== "object" ||
      record === null ||
      !("id" in record) ||
      !("title" in record) ||
      typeof record.title !== "string"
    ) {
      throw new Error("A lost item is missing its ID or name.")
    }

    return {
      id: String(record.id),
      title: record.title,
      description:
        "description" in record && typeof record.description === "string"
          ? record.description
          : "",
      category:
        "category" in record && typeof record.category === "string"
          ? record.category
          : "",
      color:
        "color" in record && typeof record.color === "string"
          ? record.color
          : "",
      date: "date" in record && typeof record.date === "string" ? record.date : "",
      location:
        "location" in record && typeof record.location === "string"
          ? record.location
          : "",
    }
  })
}

const describePhotoApiUrl = `${API_BASE_URL}/api/ai/describe-photo/`

// What Claude suggests from the photo (user story: Item Descriptions).
type Suggestion = {
  title: string
  category: string
  color: string
  description: string
}

// Reports are linked to the logged-in user, so requests must carry the Django
// session cookie plus a CSRF token (the same pattern the login screen uses).
async function getCsrfToken(): Promise<string> {
  const response = await fetch(csrfApiUrl, { credentials: "include" })
  if (!response.ok) throw new Error("Could not reach the server. Is the backend running?")
  const payload = (await response.json()) as { csrfToken?: string }
  if (!payload.csrfToken) throw new Error("The server did not return a CSRF token.")
  return payload.csrfToken
}

function localDateValue(): string {
  const date = new Date()
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

function getErrorMessage(payload: unknown, status: number): string {
  if (typeof payload === "object" && payload !== null) {
    if ("detail" in payload && typeof payload.detail === "string") {
      return payload.detail
    }
    // Field errors from the API, e.g. {"photo": ["Photo must be a JPEG..."]}
    for (const messages of Object.values(payload)) {
      if (Array.isArray(messages) && typeof messages[0] === "string") {
        return messages[0]
      }
    }
  }
  return `Could not submit the found item (HTTP ${status}).`
}

function FoundItemReport({
  initialLocation,
  onOpenInventory,
}: {
  initialLocation?: string
  onOpenInventory?: () => void
}) {
  // Changing the key after a successful submit clears every field.
  const [formKey, setFormKey] = useState(0)
  const [photo, setPhoto] = useState<Blob | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submittedItemId, setSubmittedItemId] = useState<string | null>(null)
  // Changing suggestionKey re-creates the four suggested fields with the
  // AI's values, without clearing the photo, location, or date.
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null)
  const [suggestionKey, setSuggestionKey] = useState(0)
  const [isDescribing, setIsDescribing] = useState(false)
  const [aiMessage, setAiMessage] = useState<string | null>(null)

  async function fillFromPhoto() {
    if (!photo) return
    setIsDescribing(true)
    setAiMessage(null)
    const body = new FormData()
    body.append("photo", photo, "photo.jpg")
    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(describePhotoApiUrl, {
        method: "POST",
        headers: { Accept: "application/json", "X-CSRFToken": csrfToken },
        credentials: "include",
        body,
      })
      if (response.status === 401 || response.status === 403) {
        throw new Error("Please sign in again to use AI suggestions.")
      }
      const payload: unknown = await response.json().catch(() => null)
      if (!response.ok) throw new Error(getErrorMessage(payload, response.status))
      const r = (payload ?? {}) as Record<string, unknown>
      setSuggestion({
        title: typeof r.title === "string" ? r.title : "",
        category: typeof r.category === "string" ? r.category : "",
        color: typeof r.color === "string" ? r.color : "",
        description: typeof r.description === "string" ? r.description : "",
      })
      setSuggestionKey((key) => key + 1)
      setAiMessage("AI filled in the name, category, color, and description. Please check them before submitting.")
    } catch (describeError) {
      // Fallback: nothing in the form is changed; staff fill it in by hand.
      const reason =
        describeError instanceof Error ? describeError.message : "Could not get AI suggestions."
      setAiMessage(`${reason} You can still fill in the details yourself.`)
    } finally {
      setIsDescribing(false)
    }
  }

  const [lostItems, setLostItems] = useState<LostItemOption[]>([])
  const [isLoadingLostItems, setIsLoadingLostItems] = useState(true)
  const [lostItemsError, setLostItemsError] = useState<string | null>(null)
  const [selectedLostItemId, setSelectedLostItemId] = useState("")
  const selectedLostItem = lostItems.find(
    (item) => item.id === selectedLostItemId,
  )

  useEffect(() => {
    const controller = new AbortController()

    async function loadLostItems() {
      try {
        const response = await fetch(lostItemsApiUrl, {
          headers: { Accept: "application/json" },
          credentials: "include",
          signal: controller.signal,
        })
        if (!response.ok) {
          throw new Error(`Could not load lost items (HTTP ${response.status}).`)
        }
        setLostItems(parseLostItems(await response.json()))
      } catch (loadError) {
        if (loadError instanceof Error && loadError.name === "AbortError") return
        setLostItemsError(
          loadError instanceof Error
            ? loadError.message
            : "Could not load lost items.",
        )
      } finally {
        if (!controller.signal.aborted) setIsLoadingLostItems(false)
      }
    }

    void loadLostItems()
    return () => controller.abort()
  }, [])

  async function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setIsSubmitting(true)
    setError(null)
    setSubmittedItemId(null)

    const formData = new FormData(event.currentTarget)
    const item = {
      title: String(formData.get("title") ?? "").trim(),
      description: String(formData.get("description") ?? "").trim(),
      category: readChoice(formData, "category"),
      color: readChoice(formData, "color"),
      location: readLocation(formData),
      status: "found",
      date: String(formData.get("date") ?? ""),
      storage_location: readChoice(formData, "storage_location"),
    }
    const matchedLostItemId = String(
      formData.get("matched_lost_item_id") ?? "",
    )

    // Sent as multipart form data so an optional photo can go with the report.
    const body = new FormData()
    for (const [key, value] of Object.entries(item)) body.append(key, value)
    if (matchedLostItemId) {
      body.append("matched_lost_item_id", matchedLostItemId)
    }
    if (photo) body.append("photo", photo, "photo.jpg")

    try {
      const csrfToken = await getCsrfToken()
      const response = await fetch(inventoryApiUrl, {
        method: "POST",
        // No Content-Type header: the browser sets the multipart boundary.
        headers: {
          Accept: "application/json",
          "X-CSRFToken": csrfToken,
        },
        credentials: "include",
        body,
      })

      if (response.status === 401) {
        throw new Error(
          "Your session has expired. Please log out, sign in again, and resubmit.",
        )
      }
      if (
        response.status === 403 &&
        response.headers.get("content-type")?.includes("text/html")
      ) {
        throw new Error(
          "Django rejected the request's CSRF origin. Refresh the page and try again.",
        )
      }

      const payload: unknown = await response.json()

      if (!response.ok) {
        throw new Error(getErrorMessage(payload, response.status))
      }

      if (
        typeof payload !== "object" ||
        payload === null ||
        !("id" in payload) ||
        (typeof payload.id !== "string" && typeof payload.id !== "number")
      ) {
        throw new Error(
          "The item was saved, but the API did not return its generated ID.",
        )
      }

      setSubmittedItemId(String(payload.id))
      setSelectedLostItemId("")
      setFormKey((key) => key + 1)
      setPhoto(null)
      setSuggestion(null)
      setAiMessage(null)
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "An unexpected error occurred while submitting the found item.",
      )
    } finally {
      setIsSubmitting(false)
    }
  }

  return (
    <div className="w-full max-w-4xl space-y-6">
      <section className="rounded-3xl bg-gradient-to-br from-[#004f3a] via-[#006747] to-[#00a676] p-7 text-white shadow-xl shadow-emerald-950/10 sm:p-9">
        <p className="font-['Figtree:Bold'] text-xs font-bold tracking-[0.16em] text-emerald-100 uppercase">
          Found item report
        </p>
        <h1 className="mt-2 font-['Outfit:Bold'] text-3xl leading-tight font-bold sm:text-4xl">
          Report a Found Item
        </h1>
        <p className="mt-3 max-w-2xl font-['Figtree:Medium'] text-sm leading-6 font-medium text-white/85 sm:text-base">
          Add the item details below. Submitting this report records it in the
          campus inventory.
        </p>
      </section>

      {submittedItemId && (
        <section
          className="found-item-success rounded-2xl border border-emerald-200 bg-emerald-50 p-5 text-emerald-950"
          role="status"
        >
          <p className="font-['Figtree:SemiBold'] text-base font-semibold">
            Found item recorded in inventory.
          </p>
          <p className="mt-1 text-sm">
            Generated item ID:{" "}
            <code className="found-item-id rounded bg-white px-2 py-1 font-mono">
              {submittedItemId}
            </code>
          </p>
          {onOpenInventory && (
            <button
              className="mt-4 rounded-xl bg-[#006747] px-4 py-2.5 font-['Figtree:SemiBold'] text-sm font-semibold text-white hover:bg-[#00523a]"
              onClick={onOpenInventory}
              type="button"
            >
              View inventory
            </button>
          )}
        </section>
      )}

      <form
        className="space-y-5 rounded-3xl border border-[#dce9e3] bg-white p-6 shadow-sm sm:p-8"
        key={`${formKey}-${selectedLostItemId}`}
        onSubmit={submitReport}
      >
        <div className="grid gap-5 sm:grid-cols-2">
          <label className="space-y-1.5 text-sm font-semibold text-[#17212b]">
            Item name
            <input
              autoComplete="off"
              className="w-full rounded-xl border border-[#cbd8d2] px-3 py-2.5 font-normal outline-none focus:border-[#006747] focus:ring-2 focus:ring-[#006747]/15"
              defaultValue={suggestion?.title ?? selectedLostItem?.title ?? ""}
              key={`title-${suggestionKey}`}
              maxLength={200}
              name="title"
              placeholder="e.g. Water bottle"
              required
            />
          </label>
          <ChoiceField
            key={`category-${suggestionKey}`}
            label="Category"
            name="category"
            options={ITEM_CATEGORIES}
            defaultValue={suggestion?.category ?? selectedLostItem?.category}
            otherLabel="Specify category"
            otherPlaceholder="Enter a category"
            placeholder="Select a category"
            required
          />
          <ChoiceField
            key={`color-${suggestionKey}`}
            label="Color"
            name="color"
            options={ITEM_COLORS}
            defaultValue={suggestion?.color ?? selectedLostItem?.color}
            otherLabel="Specify color"
            otherMaxLength={50}
            otherPlaceholder="e.g. Navy and white"
            placeholder="Select a color (optional)"
          />
          <ChoiceField
            label="Location found"
            defaultValue={formKey === 0 ? initialLocation : undefined}
            name="location"
            options={CAMPUS_LOCATIONS}
            otherLabel="Specify location"
            otherMaxLength={70}
            otherPlaceholder="e.g. Bus stop on Melville Road"
            placeholder="Select a campus location"
            required
          />
          <LocationDetailsField />
          <label className="space-y-1.5 text-sm font-semibold text-[#17212b]">
            Date found
            <input
              className="w-full rounded-xl border border-[#cbd8d2] px-3 py-2.5 font-normal outline-none focus:border-[#006747] focus:ring-2 focus:ring-[#006747]/15"
              defaultValue={localDateValue()}
              name="date"
              required
              type="date"
            />
          </label>
          <ChoiceField
            label="Storage location"
            name="storage_location"
            options={STORAGE_LOCATIONS}
            otherLabel="Specify storage location"
            otherPlaceholder="e.g. Lupton Hall front office"
            placeholder="Select where it's kept (optional)"
          />
          <fieldset className="space-y-2 sm:col-span-2">
            <legend className="text-sm font-semibold text-[#17212b]">
              Already in the Lost Items List? (optional)
            </legend>
            <p className="text-sm font-normal text-[#64748b]">
              If this item matches an existing report, select it to update that
              report instead of creating a duplicate. Item name, category,
              color, and description will autofill; enter where and when it
              was found. Matching a report is staff-only.
            </p>
            {lostItemsError ? (
              <p className="text-sm text-red-700" role="alert">
                {lostItemsError}
              </p>
            ) : (
              <select
                className="found-item-lost-match-select w-full rounded-xl border border-[#cbd8d2] bg-white px-3 py-2.5 font-normal outline-none focus:border-[#006747] focus:ring-2 focus:ring-[#006747]/15"
                disabled={isLoadingLostItems || lostItems.length === 0}
                name="matched_lost_item_id"
                onChange={(event) =>
                  {
                    setSelectedLostItemId(event.currentTarget.value)
                    setError(null)
                    setSubmittedItemId(null)
                    setPhoto(null)
                    setSuggestion(null)
                    setAiMessage(null)
                  }
                }
                value={selectedLostItemId}
              >
                <option value="">
                  {isLoadingLostItems
                    ? "Loading lost items…"
                    : lostItems.length === 0
                      ? "No current lost item reports"
                      : "No, this is a new item"}
                </option>
                {lostItems.map((lostItem) => (
                  <option key={lostItem.id} value={lostItem.id}>
                    {lostItem.title}
                    {lostItem.location ? ` — ${lostItem.location}` : ""}
                    {lostItem.date ? ` (${lostItem.date})` : ""}
                  </option>
                ))}
              </select>
            )}
          </fieldset>
        </div>
        <label className="block space-y-1.5 text-sm font-semibold text-[#17212b]">
          Description
          <textarea
            className="min-h-28 w-full rounded-xl border border-[#cbd8d2] px-3 py-2.5 font-normal outline-none focus:border-[#006747] focus:ring-2 focus:ring-[#006747]/15"
            defaultValue={suggestion?.description ?? selectedLostItem?.description ?? ""}
            key={`description-${suggestionKey}`}
            name="description"
            placeholder="Add helpful identifying details"
          />
        </label>

        <PhotoField disabled={isSubmitting} onChange={setPhoto} />

        {photo && (
          <div className="space-y-2">
            <button
              className="rounded-xl border border-[#006747] px-4 py-2.5 text-sm font-semibold text-[#006747] hover:bg-emerald-50 disabled:cursor-not-allowed disabled:opacity-50"
              disabled={isDescribing || isSubmitting}
              onClick={fillFromPhoto}
              type="button"
            >
              {isDescribing ? "Looking at the photo…" : "✨ Fill in details from photo"}
            </button>
            {aiMessage && (
              <p className="text-sm text-[#334155]" role="status">
                {aiMessage}
              </p>
            )}
          </div>
        )}

        {error && (
          <p
            className="rounded-xl bg-red-50 px-4 py-3 text-sm text-red-700"
            role="alert"
          >
            {error}
          </p>
        )}

        <button
          className="rounded-xl bg-[#006747] px-5 py-3 font-['Figtree:SemiBold'] text-sm font-semibold text-white transition-colors hover:bg-[#00523a] disabled:cursor-not-allowed disabled:opacity-50"
          disabled={isSubmitting}
          type="submit"
        >
          {isSubmitting ? "Recording item…" : "Record Found Item"}
        </button>
      </form>
    </div>
  )
}

export default FoundItemReport
