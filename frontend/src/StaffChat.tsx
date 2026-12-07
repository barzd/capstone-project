import { useEffect, useRef, useState, type FormEvent } from "react"
import { API_BASE_URL } from "./api-base-url"

type Message = {
  id: string
  text: string
  from_staff: boolean
  created_at: string
}
type Conversation = {
  id: string
  username: string
  last_message_at: string
}

const studentChatUrl = `${API_BASE_URL}/api/staff-chat/`
const helpUrl = `${studentChatUrl}help/`
const inboxUrl = `${API_BASE_URL}/api/staff/chat/`
const refreshInterval = 10000
const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
})
const panelClass =
  "min-w-0 rounded-2xl border border-[#dce9e3] bg-white p-5 shadow-sm"

async function chatRequest<T>(
  url: string,
  options: RequestInit = {},
): Promise<T> {
  const response = await fetch(url, { ...options, credentials: "include" })
  const data = await response.json().catch(() => null)
  if (response.status === 401 || response.status === 403) {
    throw new Error(
      "Your session could not access this chat. Sign in again and retry.",
    )
  }
  if (!response.ok) {
    const detail = data?.detail ?? data?.text?.[0] ?? data?.question?.[0]
    throw new Error(
      typeof detail === "string"
        ? detail
        : "Could not reach Staff Chat. Try again.",
    )
  }
  if (data === null) throw new Error("Could not read the Staff Chat response.")
  return data
}

async function postChat<T>(
  url: string,
  payload: { text: string } | { question: string },
) {
  const { csrfToken } = await chatRequest<{ csrfToken: string }>(
    `${API_BASE_URL}/api/auth/csrf/`,
  )
  return chatRequest<T>(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-CSRFToken": csrfToken },
    body: JSON.stringify(payload),
  })
}

function useChatFeed<T>(url: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState("")
  const [revision, setRevision] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    let timeout: number | undefined

    async function load() {
      try {
        const next = await chatRequest<T>(url, { signal: controller.signal })
        if (controller.signal.aborted) return
        setData(next)
        setError("")
      } catch (error) {
        if (controller.signal.aborted) return
        setError(
          error instanceof Error
            ? error.message
            : "Could not refresh Staff Chat.",
        )
      }
      if (!controller.signal.aborted)
        timeout = window.setTimeout(load, refreshInterval)
    }

    void load()
    return () => {
      controller.abort()
      window.clearTimeout(timeout)
    }
  }, [url, revision])

  return { data, error, refresh: () => setRevision((value) => value + 1) }
}

type FeedErrorProps = {
  error: string
  onRetry: () => void
}

function FeedError({ error, onRetry }: FeedErrorProps) {
  return (
    <div className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">
      <p role="alert">{error}</p>
      <button
        className="mt-1 font-semibold underline"
        onClick={onRetry}
        type="button"
      >
        Retry
      </button>
    </div>
  )
}

function ChatThread({
  url,
  student,
  compact = false,
}: {
  url: string
  student?: string
  compact?: boolean
}) {
  const { data: messages, error, refresh } = useChatFeed<Message[]>(url)
  const [draft, setDraft] = useState("")
  const [sending, setSending] = useState(false)
  const [sendError, setSendError] = useState("")
  const thread = useRef<HTMLDivElement>(null)
  const followLatest = useRef(true)
  const lastMessageId = messages?.at(-1)?.id

  useEffect(() => {
    if (thread.current && followLatest.current)
      thread.current.scrollTop = thread.current.scrollHeight
  }, [lastMessageId])

  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const text = draft.trim()
    if (!text || sending) return

    setSending(true)
    setSendError("")
    try {
      await postChat<Message>(url, { text })
      setDraft("")
      followLatest.current = true
      refresh()
    } catch (error) {
      setSendError(
        error instanceof Error ? error.message : "Could not send your message.",
      )
    } finally {
      setSending(false)
    }
  }

  return (
    <section
      className={compact ? "flex h-full min-h-0 flex-col p-4" : panelClass}
    >
      {!compact && (
        <h2 className="text-lg font-semibold text-[#17212b]">
          {student ?? "Your conversation"}
        </h2>
      )}
      {error && <FeedError error={error} onRetry={refresh} />}
      {!messages && !error && (
        <p className="mt-4 text-sm text-[#64748b]" role="status">
          Loading messages…
        </p>
      )}
      {messages?.length === 0 && (
        <p className="mt-4 text-sm text-[#64748b]">
          Send a message to start the conversation.
        </p>
      )}
      {messages && messages.length > 0 && (
        <div
          aria-label="Conversation messages"
          className={`overflow-y-auto rounded-xl border border-[#dce9e3] bg-[#f8faf9] p-3 ${
            compact ? "min-h-0 flex-1" : "mt-4 max-h-[28rem] min-h-32 sm:p-4"
          }`}
          onScroll={(event) => {
            const { scrollHeight, scrollTop, clientHeight } =
              event.currentTarget
            followLatest.current = scrollHeight - scrollTop - clientHeight < 48
          }}
          ref={thread}
          role="log"
          tabIndex={0}
        >
          <ol className="space-y-3">
            {messages.map((message) => {
              const outgoing = message.from_staff === Boolean(student)
              const name = message.from_staff
                ? "Lost & Found staff"
                : (student ?? "You")
              return (
                <li
                  className={`flex ${
                    outgoing ? "justify-end" : "justify-start"
                  }`}
                  key={message.id}
                >
                  <div
                    className={`max-w-[90%] rounded-xl border border-[#dce9e3] px-3 py-2 sm:max-w-[80%] ${
                      outgoing ? "bg-emerald-50" : "bg-white"
                    }`}
                  >
                    <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#64748b]">
                      <span className="font-semibold text-[#17212b]">
                        {name}
                      </span>
                      <time dateTime={message.created_at}>
                        {dateFormat.format(new Date(message.created_at))}
                      </time>
                    </div>
                    <p className="mt-1 whitespace-pre-wrap text-sm text-[#17212b] [overflow-wrap:anywhere]">
                      {message.text}
                    </p>
                  </div>
                </li>
              )
            })}
          </ol>
        </div>
      )}
      <form
        className={compact ? "mt-auto shrink-0 pt-3" : "mt-5"}
        onSubmit={send}
      >
        <label className="block text-sm font-semibold text-[#17212b]">
          {student ? "Reply" : "Message"}
          <textarea
            className="mt-1 block w-full rounded-xl border border-[#cbd8d2] px-3 py-2 font-normal"
            disabled={sending}
            maxLength={2000}
            onChange={(event) => setDraft(event.target.value)}
            required
            rows={compact ? 2 : 3}
            value={draft}
          />
        </label>
        {sendError && (
          <p className="mt-2 text-sm text-red-700" role="alert">
            {sendError}
          </p>
        )}
        <button
          className="mt-3 rounded-xl bg-[#006747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#00523a] disabled:opacity-60"
          disabled={sending || !draft.trim()}
          type="submit"
        >
          {sending ? "Sending…" : student ? "Send reply" : "Send message"}
        </button>
      </form>
    </section>
  )
}

function StaffInbox() {
  const {
    data: conversations,
    error,
    refresh,
  } = useChatFeed<Conversation[]>(inboxUrl)
  const [selection, setSelection] = useState("")
  const selected = conversations?.find(
    (conversation) => conversation.id === selection,
  )

  return (
    <div className="grid gap-4 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <section className={panelClass}>
        <h2 className="text-lg font-semibold text-[#17212b]">Conversations</h2>
        {error && <FeedError error={error} onRetry={refresh} />}
        {!conversations && !error && (
          <p className="mt-3 text-sm text-[#64748b]" role="status">
            Loading conversations…
          </p>
        )}
        {conversations?.length === 0 && (
          <p className="mt-3 text-sm text-[#64748b]">
            No student messages yet.
          </p>
        )}
        <ul className="mt-3 space-y-1">
          {conversations?.map((conversation) => (
            <li key={conversation.id}>
              <button
                aria-pressed={selection === conversation.id}
                className={`w-full rounded-lg px-3 py-2 text-left hover:bg-emerald-50 ${
                  selection === conversation.id ? "bg-emerald-50" : ""
                }`}
                onClick={() => setSelection(conversation.id)}
                type="button"
              >
                <span className="block break-words text-sm font-semibold text-[#17212b]">
                  {conversation.username}
                </span>
                <time
                  className="block text-xs text-[#64748b]"
                  dateTime={conversation.last_message_at}
                >
                  {dateFormat.format(new Date(conversation.last_message_at))}
                </time>
              </button>
            </li>
          ))}
        </ul>
      </section>
      {selected ? (
        <ChatThread
          key={selected.id}
          student={selected.username}
          url={`${inboxUrl}${encodeURIComponent(selected.id)}/`}
        />
      ) : (
        <p className="text-sm text-[#64748b]">
          Select a conversation to read and reply.
        </p>
      )}
    </div>
  )
}

const helpActions: Record<string, string> = {
  "report-lost": "Report a lost item",
  "report-found": "Report a found item",
  "report-list": "Browse reports",
  "schedule-pickup": "Schedule pickup",
  notifications: "View notifications",
  "campus-map": "Open campus map",
  "item-passport": "Open Item Passport",
  staff: "Switch to Staff messages",
}

const suggestedQuestions = [
  "How do I report a lost item?",
  "How do I report a found item?",
  "How do I schedule a pickup?",
]

type HelpReply = {
  answer: string
  action: string
  source: "ai" | "guide"
}

function ChatHelp({ onAction }: { onAction: (action: string) => void }) {
  const [entries, setEntries] = useState<{
    question: string
    reply: HelpReply
  }[]>([])
  const [draft, setDraft] = useState("")
  const [pending, setPending] = useState("")
  const [error, setError] = useState("")
  const history = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (history.current)
      history.current.scrollTop = history.current.scrollHeight
  }, [entries, pending])

  async function ask(question: string) {
    const text = question.trim()
    if (!text || pending) return
    setPending(text)
    setError("")
    setDraft(text)
    try {
      const reply = await postChat<HelpReply>(helpUrl, { question: text })
      setEntries((previous) => [...previous, { question: text, reply }])
      setDraft("")
    } catch (error) {
      setError(
        error instanceof Error ? error.message : "AI help is unavailable.",
      )
    } finally {
      setPending("")
    }
  }

  return (
    <section className="flex h-full min-h-0 flex-col p-4">
      <div
        className="min-h-0 flex-1 space-y-3 overflow-y-auto"
        ref={history}
        role="log"
        aria-label="AI help messages"
        tabIndex={0}
      >
        <p className="text-sm text-[#64748b]">
          Ask how to use Lost &amp; Found. Questions are sent to Claude when AI
          is available. Use Staff messages for personal or case-specific
          details.
        </p>
        {entries.length === 0 && !pending && (
          <div className="flex flex-wrap gap-2">
            {suggestedQuestions.map((question) => (
              <button
                className="rounded-lg border border-[#cbd8d2] px-2.5 py-1.5 text-left text-xs font-semibold text-[#006747] hover:bg-emerald-50"
                key={question}
                onClick={() => void ask(question)}
                type="button"
              >
                {question}
              </button>
            ))}
          </div>
        )}
        {entries.map(({ question, reply }, index) => (
          <div className="space-y-2" key={index}>
            <p className="ml-auto w-fit max-w-[90%] rounded-xl bg-emerald-50 px-3 py-2 text-sm text-[#17212b] [overflow-wrap:anywhere]">
              {question}
            </p>
            <div className="rounded-xl border border-[#dce9e3] bg-[#f8faf9] px-3 py-2 text-sm text-[#17212b]">
              <p className="mb-1 text-xs font-semibold text-[#006747]">
                {reply.source === "ai" ? "AI help" : "Built-in guide"}
              </p>
              <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">
                {reply.answer}
              </p>
              {Object.prototype.hasOwnProperty.call(
                helpActions,
                reply.action,
              ) && (
                <button
                  className="mt-2 text-left font-semibold text-[#006747] underline underline-offset-4"
                  onClick={() => onAction(reply.action)}
                  type="button"
                >
                  {helpActions[reply.action]}
                </button>
              )}
            </div>
          </div>
        ))}
        {pending && (
          <div className="space-y-2">
            <p className="ml-auto w-fit max-w-[90%] rounded-xl bg-emerald-50 px-3 py-2 text-sm text-[#17212b] [overflow-wrap:anywhere]">
              {pending}
            </p>
            <p className="text-sm text-[#64748b]" role="status">
              Preparing an answer…
            </p>
          </div>
        )}
      </div>
      <form
        className="shrink-0 pt-3"
        onSubmit={(event) => {
          event.preventDefault()
          void ask(draft)
        }}
      >
        <label className="block text-sm font-semibold text-[#17212b]">
          Question
          <textarea
            className="mt-1 block w-full rounded-xl border border-[#cbd8d2] px-3 py-2 font-normal"
            disabled={!!pending}
            maxLength={500}
            onChange={(event) => setDraft(event.target.value)}
            required
            rows={2}
            value={draft}
          />
        </label>
        {error && (
          <p className="mt-2 text-sm text-red-700" role="alert">
            {error}
          </p>
        )}
        <button
          className="mt-3 rounded-xl bg-[#006747] px-4 py-2 text-sm font-semibold text-white hover:bg-[#00523a] disabled:opacity-60"
          disabled={!!pending || !draft.trim()}
          type="submit"
        >
          Ask AI
        </button>
      </form>
    </section>
  )
}

export function StaffChatBox({
  onClose,
  onSelectPage,
}: {
  onClose: () => void
  onSelectPage: (page: string) => void
}) {
  const [tab, setTab] = useState<"staff" | "help">("staff")
  const closeButton = useRef<HTMLButtonElement>(null)
  const staffTab = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const opener = document.activeElement
    closeButton.current?.focus()
    return () => {
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus()
    }
  }, [])

  return (
    <section
      aria-labelledby="student-chatbox-title"
      className="fixed inset-x-3 bottom-3 z-40 mx-auto flex h-[min(38rem,calc(100dvh_-_1.5rem))] max-w-md flex-col overflow-hidden rounded-2xl border border-[#dce9e3] bg-white shadow-2xl sm:inset-x-auto sm:right-6 sm:bottom-3 sm:w-[27rem]"
      id="student-chatbox"
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.stopPropagation()
          onClose()
        }
      }}
      role="dialog"
    >
      <header className="flex shrink-0 items-center justify-between gap-2 bg-[#004f3a] px-4 py-3 text-white">
        <h2 className="font-bold" id="student-chatbox-title">
          Lost &amp; Found Chat
        </h2>
        <button
          className="rounded-md border border-white/40 px-2.5 py-1 text-sm font-semibold hover:bg-white/20"
          onClick={onClose}
          ref={closeButton}
          type="button"
        >
          Close
        </button>
      </header>
      <div
        aria-label="Chat mode"
        className="grid shrink-0 grid-cols-2 gap-2 border-b border-[#dce9e3] p-2"
        role="group"
      >
        <button
          aria-pressed={tab === "staff"}
          className={`rounded-lg px-2 py-2 text-sm font-semibold text-[#006747] ${
            tab === "staff" ? "bg-emerald-50" : "hover:bg-emerald-50"
          }`}
          onClick={() => setTab("staff")}
          ref={staffTab}
          type="button"
        >
          Staff messages
        </button>
        <button
          aria-pressed={tab === "help"}
          className={`rounded-lg px-2 py-2 text-sm font-semibold text-[#006747] ${
            tab === "help" ? "bg-emerald-50" : "hover:bg-emerald-50"
          }`}
          onClick={() => setTab("help")}
          type="button"
        >
          AI help
        </button>
      </div>
      <div
        className={
          tab === "staff" ? "min-h-0 flex-1 overflow-y-auto" : "hidden"
        }
      >
        <ChatThread compact url={studentChatUrl} />
      </div>
      <div
        className={tab === "help" ? "min-h-0 flex-1 overflow-y-auto" : "hidden"}
      >
        <ChatHelp
          onAction={(action) => {
            if (action === "staff") {
              setTab("staff")
              staffTab.current?.focus()
            } else {
              onClose()
              onSelectPage(action)
            }
          }}
        />
      </div>
    </section>
  )
}

export default function StaffChat() {
  return (
    <div className="w-full max-w-6xl space-y-5">
      <header className="rounded-3xl bg-[#004f3a] p-7 text-white sm:p-9">
        <h1 className="text-3xl font-bold sm:text-4xl">Staff Inbox</h1>
      </header>
      <StaffInbox />
    </div>
  )
}
