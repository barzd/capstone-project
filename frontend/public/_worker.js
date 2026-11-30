const djangoOrigin = "https://capstone-project-lwov.onrender.com"

export default {
  async fetch(request, env) {
    const publicUrl = new URL(request.url)
    if (!/^\/(api|admin|accounts|static|inventory-return|forgot-password|reset-password)(\/|$)/.test(publicUrl.pathname)) {
      return env.ASSETS.fetch(request)
    }
    const upstreamUrl = new URL(djangoOrigin)
    upstreamUrl.pathname = publicUrl.pathname
    upstreamUrl.search = publicUrl.search

    const upstreamRequest = new Request(upstreamUrl, {
      method: request.method,
      headers: request.headers,
      body: request.body,
      duplex: "half",
      redirect: "manual",
      cache: "no-store",
    })
    upstreamRequest.headers.delete("Host")
    upstreamRequest.headers.set("X-Forwarded-Host", publicUrl.host)

    const upstream = await fetch(upstreamRequest)
    const response = new Response(upstream.body, upstream)
    response.headers.set("Cache-Control", "private, no-store")

    const location = response.headers.get("Location")
    if (location) {
      const target = new URL(location, upstreamUrl)
      if (target.origin === djangoOrigin) {
        response.headers.set("Location", publicUrl.origin + target.pathname + target.search + target.hash)
      }
    }
    return response
  },
}
