import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react"

type Confirmation = {
  title: string
  message: string
  confirmLabel: string
  destructive?: boolean
}

type Confirm = (options: Confirmation) => Promise<boolean>

const ConfirmationContext = createContext<Confirm | null>(null)

export function useConfirmation() {
  const confirm = useContext(ConfirmationContext)
  if (!confirm) throw new Error("A confirmation provider is required.")
  return confirm
}

export function ConfirmationProvider({ children }: { children: ReactNode }) {
  const [options, setOptions] = useState<Confirmation | null>(null)
  const resolvePending = useRef<((confirmed: boolean) => void) | null>(null)

  useEffect(() => () => {
    resolvePending.current?.(false)
    resolvePending.current = null
  }, [])

  function confirm(next: Confirmation) {
    if (resolvePending.current) return Promise.resolve(false)
    return new Promise<boolean>((resolve) => {
      resolvePending.current = resolve
      setOptions(next)
    })
  }

  function finish(confirmed: boolean) {
    const resolve = resolvePending.current
    resolvePending.current = null
    setOptions(null)
    resolve?.(confirmed)
  }

  return (
    <ConfirmationContext.Provider value={confirm}>
      {children}
      {options && <Dialog options={options} onClose={finish} />}
    </ConfirmationContext.Provider>
  )
}

function Dialog({
  options,
  onClose,
}: {
  options: Confirmation
  onClose: (confirmed: boolean) => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)

  useEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    cancel.current?.focus()
  }, [])

  return (
    <dialog
      aria-describedby="confirmation-message"
      aria-labelledby="confirmation-title"
      className="m-auto w-[calc(100%_-_2rem)] max-w-md rounded-2xl border border-[#dce9e3] bg-white p-6 text-[#17212b] shadow-2xl backdrop:bg-slate-950/45"
      onClose={(event) => {
        if (!event.currentTarget.open) onClose(event.currentTarget.returnValue === "confirm")
      }}
      ref={dialog}
    >
      <h2 className="text-xl font-bold" id="confirmation-title">{options.title}</h2>
      <p className="mt-2 whitespace-pre-line text-sm leading-6 text-[#64748b]" id="confirmation-message">{options.message}</p>
      <form className="mt-6 flex flex-wrap justify-end gap-3" method="dialog">
        <button className="rounded-xl border border-[#cbd8d2] px-4 py-2 text-sm font-semibold" ref={cancel} type="submit" value="cancel">
          Cancel
        </button>
        <button
          className={`rounded-xl px-4 py-2 text-sm font-semibold text-white ${options.destructive ? "bg-red-700 hover:bg-red-800" : "bg-[#006747] hover:bg-[#00523a]"}`}
          type="submit"
          value="confirm"
        >
          {options.confirmLabel}
        </button>
      </form>
    </dialog>
  )
}
