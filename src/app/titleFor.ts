import { resolveMessage } from "@/core/erepository/resolveMessage"
import type { ERepository } from "@/core/types/types"
import type { Route } from "./routes"

export const APP_TITLE = "ISO 20022 MIG Editor"

/**
 * A MIG's `name:version` key as people read it. Routes carry only the key, so
 * the split is a guess at the last colon — right unless a version has one.
 */
function migLabel(key: string): string {
  const i = key.lastIndexOf(":")
  return i === -1 ? key : `${key.slice(0, i)} ${key.slice(i + 1)}`
}

function pageTitle(route: Route, repo: ERepository): string | null {
  switch (route.name) {
    case "home":
      return "MIGs"
    case "browse":
      return route.tab === "sets"
        ? "Message sets · e-Repository"
        : "e-Repository"
    case "message": {
      const message = resolveMessage(repo, route.code)?.current
      return message
        ? `${message.identifier} ${message.name}`
        : "Message not found"
    }
    case "mig":
      return migLabel(route.key)
    case "history":
      return `History · ${migLabel(route.key)}`
    case "compare":
      return `Compare ${migLabel(route.a)} ↔ ${migLabel(route.b)}`
    case "merge":
      return `Merge · ${migLabel(route.key)}`
    case "trash":
      return "Trash"
    case "reset":
      return "Reset"
    case "notFound":
      return "Page not found"
  }
}

/**
 * The document title for a route — what a tab, a history entry and a bookmark
 * show. The page comes first so it survives a narrow tab.
 */
export function titleFor(route: Route, repo: ERepository): string {
  const page = pageTitle(route, repo)
  return page ? `${page} · ${APP_TITLE}` : APP_TITLE
}
