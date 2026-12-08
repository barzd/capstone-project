import { useEffect, useState, type FormEvent } from "react"
import { API_BASE_URL } from "./api-base-url"
import { ITEM_CATEGORIES } from "./reportOptions"
import { useConfirmation } from "./ConfirmationDialog"

type Passport = {
  id: string
  name: string
  category: string
  serial_number: string
  description: string
}

const passportsUrl = `${API_BASE_URL}/api/item-passports/`
const cardClass =
  "rounded-2xl border border-[#dce9e3] bg-white p-5 shadow-sm sm:p-6"
const fieldClass =
  "mt-1.5 w-full rounded-xl border border-[#cbd8d2] px-3 py-2 font-normal"
const buttonClass =
  "rounded-xl bg-[#006747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#00523a] disabled:opacity-50"

async function passportRequest(url: string, options: RequestInit = {}) {
  const response = await fetch(url, { ...options, credentials: "include" })
  if (response.status === 401 || response.status === 403) {
    throw new Error("Sign in again to access your Item Passport.")
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const messages =
      data && typeof data === "object" ? Object.values(data).flat() : []
    const detail = messages.find((message) => typeof message === "string")
    throw new Error(
      typeof detail === "string"
        ? detail
        : "Could not complete the Item Passport request.",
    )
  }
  return data
}

export default function ItemPassport() {
  const confirm = useConfirmation()
  const [items, setItems] = useState<Passport[] | null>(null)
  const [editing, setEditing] = useState<Passport | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [message, setMessage] = useState("")
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    void passportRequest(passportsUrl, { signal: controller.signal })
      .then((data) => {
        if (!Array.isArray(data))
          throw new Error("Could not read your registered items.")
        if (!controller.signal.aborted) setItems(data)
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted) setError(error.message)
      })
    return () => controller.abort()
  }, [attempt])

  async function changeItem(
    method: "POST" | "PATCH" | "DELETE",
    item?: Passport,
    fields?: FormData,
  ) {
    setBusy(true)
    setError("")
    setMessage("")
    try {
      const { csrfToken } = await passportRequest(
        `${API_BASE_URL}/api/auth/csrf/`,
      )
      const data = await passportRequest(
        item ? `${passportsUrl}${encodeURIComponent(item.id)}/` : passportsUrl,
        {
          method,
          headers: {
            "X-CSRFToken": csrfToken,
            "Content-Type": "application/json",
          },
          body: fields ? JSON.stringify(Object.fromEntries(fields)) : undefined,
        },
      )
      setItems((previous) => {
        if (!previous) return previous
        if (method === "DELETE")
          return previous.filter(({ id }) => id !== item?.id)
        if (method === "PATCH")
          return previous.map((entry) => (entry.id === item?.id ? data : entry))
        return [data, ...previous]
      })
      setEditing(undefined)
      setMessage(method === "DELETE" ? "Item removed." : "Item saved.")
    } catch (error) {
      setError(
        error instanceof Error
          ? error.message
          : "Could not update your Item Passport.",
      )
    } finally {
      setBusy(false)
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    void changeItem(
      editing ? "PATCH" : "POST",
      editing ?? undefined,
      new FormData(event.currentTarget),
    )
  }

  function openForm(item: Passport | null) {
    setError("")
    setMessage("")
    setEditing(item)
  }

  return (
    <section className="item-passport w-full max-w-5xl space-y-5">
      <header className="flex flex-wrap items-center justify-between gap-4 rounded-3xl bg-[#004f3a] p-7 text-white sm:p-9">
        <div>
          <h1 className="text-3xl font-bold sm:text-4xl">
            Digital Item Passport
          </h1>
          <p className="mt-2 text-sm text-white/90">
            Privately register belongings so you have their details if they go
            missing.
          </p>
        </div>
        {editing === undefined && items !== null && (
          <button
            className="rounded-xl bg-white px-4 py-2 text-sm font-semibold text-[#006747] disabled:opacity-50"
            disabled={busy}
            onClick={() => openForm(null)}
            type="button"
          >
            Register item
          </button>
        )}
      </header>
      {error && (
        <p
          className="rounded-xl bg-red-50 p-4 text-sm text-red-700"
          role="alert"
        >
          {error}
        </p>
      )}
      {message && (
        <p className="text-sm font-medium text-[#006747]" role="status">
          {message}
        </p>
      )}
      {editing !== undefined && (
        <form className={cardClass} key={editing?.id ?? "new"} onSubmit={save}>
          <h2 className="text-xl font-semibold text-[#17212b]">
            {editing ? "Edit item" : "Register an item"}
          </h2>
          <fieldset
            className="mt-4 grid gap-4 text-sm font-semibold text-[#17212b] sm:grid-cols-2"
            disabled={busy}
          >
            <label>
              Item name
              <input
                className={fieldClass}
                defaultValue={editing?.name}
                maxLength={150}
                name="name"
                required
              />
            </label>
            <label>
              Category
              <select
                className={fieldClass}
                defaultValue={editing?.category ?? ""}
                name="category"
              >
                <option value="">Select a category</option>
                {ITEM_CATEGORIES.map((category) => (
                  <option key={category}>{category}</option>
                ))}
                <option>Other</option>
                {editing?.category &&
                  editing.category !== "Other" &&
                  !ITEM_CATEGORIES.includes(editing.category) && (
                    <option>{editing.category}</option>
                  )}
              </select>
            </label>
            <label className="sm:col-span-2">
              Serial number
              <input
                className={fieldClass}
                defaultValue={editing?.serial_number}
                maxLength={150}
                name="serial_number"
              />
            </label>
            <label className="sm:col-span-2">
              Description
              <textarea
                className={fieldClass}
                defaultValue={editing?.description}
                maxLength={1000}
                name="description"
                rows={3}
              />
            </label>
          </fieldset>
          <div className="mt-5 flex gap-3">
            <button className={buttonClass} disabled={busy} type="submit">
              {busy ? "Saving…" : "Save item"}
            </button>
            <button
              className="px-3 text-sm font-semibold text-[#475569]"
              disabled={busy}
              onClick={() => {
                setEditing(undefined)
                setError("")
              }}
              type="button"
            >
              Cancel
            </button>
          </div>
        </form>
      )}
      {items === null ? (
        error ? (
          <button
            className={buttonClass}
            onClick={() => {
              setError("")
              setAttempt((previous) => previous + 1)
            }}
            type="button"
          >
            Retry
          </button>
        ) : (
          <p className="text-sm text-[#64748b]" role="status">
            Loading registered items…
          </p>
        )
      ) : items.length === 0 ? (
        editing === undefined && (
          <p className={cardClass}>You haven’t registered any items yet.</p>
        )
      ) : (
        <ul className="grid gap-4 lg:grid-cols-2">
          {items.map((item) => (
            <li className={cardClass} key={item.id}>
              <h2 className="break-words text-lg font-semibold text-[#17212b]">
                {item.name}
              </h2>
              {item.category && (
                <p className="mt-1 text-sm text-[#64748b]">{item.category}</p>
              )}
              {item.serial_number && (
                <p className="mt-2 break-words text-sm text-[#475569]">
                  Serial number · {item.serial_number}
                </p>
              )}
              {item.description && (
                <p className="mt-2 break-words whitespace-pre-wrap text-sm text-[#475569]">
                  {item.description}
                </p>
              )}
              <div className="mt-4 flex gap-4 text-sm font-semibold">
                <button
                  className="text-[#006747] underline disabled:opacity-50"
                  disabled={busy || editing !== undefined}
                  onClick={() => openForm(item)}
                  type="button"
                >
                  Edit
                </button>
                <button
                  className="text-red-700 underline disabled:opacity-50"
                  disabled={busy || editing !== undefined}
                  onClick={async () => {
                    if (
                      await confirm({
                        title: "Remove registered item?",
                        message: `"${item.name}" will be removed from your Item Passport.`,
                        confirmLabel: "Remove item",
                        destructive: true,
                      })
                    )
                      void changeItem("DELETE", item)
                  }}
                  type="button"
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
