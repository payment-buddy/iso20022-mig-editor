import { useEffect, useState } from "react"
import { parseHash, ROUTE_REPLACED_EVENT, type Route } from "./routes"

/** Current route, kept in sync with `location.hash`. */
export function useRoute(): Route {
  const [route, setRoute] = useState<Route>(() =>
    parseHash(window.location.hash)
  )
  useEffect(() => {
    const handler = () => setRoute(parseHash(window.location.hash))
    window.addEventListener("hashchange", handler)
    // In-place rewrites (`replaceRoute`) raise no `hashchange` of their own.
    window.addEventListener(ROUTE_REPLACED_EVENT, handler)
    return () => {
      window.removeEventListener("hashchange", handler)
      window.removeEventListener(ROUTE_REPLACED_EVENT, handler)
    }
  }, [])
  return route
}
