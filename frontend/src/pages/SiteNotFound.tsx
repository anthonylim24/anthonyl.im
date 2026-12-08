import { Link } from "react-router-dom"
import { useTabTitle } from "@/hooks/useTabTitle"
import { sx } from "@/styles/merge"
import { siteNotFound } from "@/styles/chatbot.stylex"
import "@/chat/chat.css"

/** Unknown top-level routes, in Lim's sorbet register (tokens from chat.css). */
export function SiteNotFound() {
  // The shell's title is Lim's; a tab and a history entry should say what this page is.
  useTabTitle("Page not found · anthonyl.im")
  return (
    <main {...sx(siteNotFound.root, 'chatbot-shadow')}>
      <p {...sx(siteNotFound.code)}>404</p>
      <h1 {...sx(siteNotFound.title)}>This page is not here.</h1>
      <p {...sx(siteNotFound.body)}>
        The address does not match a page on anthonyl.im.
      </p>
      <div {...sx(siteNotFound.actions)}>
        <Link to="/" {...sx(siteNotFound.primaryLink)}>
          Ask Anthony
        </Link>
        <Link to="/breathwork" {...sx(siteNotFound.secondaryLink)}>
          BreathFlow
        </Link>
      </div>
    </main>
  )
}
