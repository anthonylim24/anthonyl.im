import { render } from "@testing-library/react"
import { describe, expect, it } from "vitest"
import MessageContent from "@/components/message-content"

// The model writes replies, and a prompt can steer it: an <img> would make the
// visitor's browser fetch whatever host the model names.
describe("MessageContent images", () => {
  it("renders a markdown image as a link, never an <img>", () => {
    const { container } = render(<MessageContent content="Look: ![a cat](https://example.com/cat.png?id=secret)" />)
    expect(container.querySelector("img")).toBeNull()
    const link = container.querySelector("a")
    expect(link?.getAttribute("href")).toBe("https://example.com/cat.png?id=secret")
    expect(link?.getAttribute("rel")).toContain("nofollow")
    expect(link?.textContent).toContain("a cat")
  })

  it("renders a non-http image as plain text", () => {
    const { container } = render(<MessageContent content="![x](javascript:alert(1)) ![y](data:image/png;base64,AAAA)" />)
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("a")).toBeNull()
    expect(container.textContent).toContain("x")
  })

  it("keeps a raw <img> tag in the text from loading", () => {
    const { container } = render(<MessageContent content={'<img src="https://example.com/t.gif">'} />)
    expect(container.querySelector("img")).toBeNull()
  })
})
