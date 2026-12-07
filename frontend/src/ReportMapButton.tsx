import { findReportBuilding } from "./campus-inventory"

export default function ReportMapButton({
  location,
  onOpen,
}: {
  location: string
  onOpen: (building: string) => void
}) {
  const building = findReportBuilding(location)
  if (!building) return null

  return (
    <button
      className="mt-2 block text-sm font-semibold text-[#006747] underline underline-offset-4 hover:text-[#00523a]"
      onClick={() => onOpen(building.name)}
      type="button"
    >
      Show on campus map
    </button>
  )
}
