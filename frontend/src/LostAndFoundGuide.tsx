const guides = {
  "how-it-works": {
    title: "How It Works",
    intro:
      "Report a lost or found item, check for a match, and arrange a campus pickup.",
    topics: [
      {
        title: "Report what you lost or found",
        body: "Include the item type, the approximate date and location, and enough detail to help someone recognize it. Keep a distinctive detail private so you can use it to verify ownership.",
        actions: [
          { label: "Report lost item", page: "report-lost" },
          { label: "Report found item", page: "report-found" },
        ],
      },
      {
        title: "Check existing reports",
        body: "Browse the Report List and compare the date, location, and description. Save a report if you want to come back to it later.",
        actions: [{ label: "Browse reports", page: "report-list" }],
      },
      {
        title: "Schedule pickup",
        body: "Enter your pickup details, then select an available found item in the Report List to submit your appointment. Check Notifications for your pickup status.",
        actions: [
          { label: "Schedule pickup", page: "schedule-pickup" },
          { label: "View notifications", page: "notifications" },
        ],
      },
    ],
  },
  "rules-safety": {
    title: "Rules & Safety",
    intro:
      "Protect personal information and use a staffed campus location for item returns.",
    topics: [
      {
        title: "Keep personal information private",
        body: "Leave phone numbers, home addresses, student ID numbers, and passwords out of reports. Check that any photo you upload hides personal information and access codes.",
        actions: [],
      },
      {
        title: "Verify ownership before handing over an item",
        body: "Ask the person claiming an item to describe a distinctive detail that was left out of the report. Share proof of ownership privately with campus staff when needed.",
        actions: [],
      },
      {
        title: "Use staffed campus locations",
        body: "Use the pickup location listed on your appointment. If an item looks suspicious or hazardous, leave it where it is and contact University Police.",
        actions: [{ label: "Open campus map", page: "campus-map" }],
      },
    ],
  },
}

export default function LostAndFoundGuide({
  page,
  onSelect,
}: {
  page: keyof typeof guides
  onSelect: (page: string) => void
}) {
  const { title, intro, topics } = guides[page]

  return (
    <div className="w-full max-w-6xl space-y-5">
      <header className="rounded-3xl bg-[#004f3a] p-7 text-white sm:p-9">
        <h1 className="text-3xl font-bold sm:text-4xl">{title}</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 sm:text-base">{intro}</p>
      </header>
      <div className="grid gap-4 lg:grid-cols-3">
        {topics.map(({ title, body, actions }) => (
          <section
            className="flex flex-col rounded-2xl border border-[#dce9e3] bg-white p-6 shadow-sm"
            key={title}
          >
            <h2 className="text-lg font-semibold text-[#17212b]">{title}</h2>
            <p className="mt-2 flex-1 text-sm leading-6 text-[#475569]">
              {body}
            </p>
            {actions.length > 0 && (
              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-2">
                {actions.map(({ label, page }) => (
                  <button
                    className="text-sm font-semibold text-[#006747] underline underline-offset-4 hover:text-[#00523a]"
                    key={page}
                    onClick={() => onSelect(page)}
                    type="button"
                  >
                    {label}
                  </button>
                ))}
              </div>
            )}
          </section>
        ))}
      </div>
    </div>
  )
}
