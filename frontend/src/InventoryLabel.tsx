import { createPortal } from "react-dom"
import { QRCodeSVG } from "qrcode.react"
import "./inventory-print.css"

export default function InventoryLabel({ id, title }: { id: string; title: string }) {
  const recordUrl = new URL(import.meta.env.BASE_URL, window.location.origin)
  recordUrl.searchParams.set("inventory_item", id)

  return (
    <>
      <button
        className="rounded-lg bg-[#006747] px-3 py-2 text-sm font-semibold text-white hover:bg-[#00523a]"
        onClick={() => window.print()}
        type="button"
      >
        Print inventory label
      </button>
      {createPortal(
        <div aria-hidden="true" className="inventory-print-label">
          <QRCodeSVG value={recordUrl.toString()} size={112} level="M" marginSize={4} />
          <div>
            <p className="inventory-print-heading">FSC Lost &amp; Found</p>
            <p className="inventory-print-title">{title}</p>
            <p className="inventory-print-id">ID {id}</p>
            <p>Scan to open staff inventory</p>
          </div>
        </div>,
        document.body,
      )}
    </>
  )
}
