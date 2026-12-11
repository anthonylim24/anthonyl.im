import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"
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

  it("renders an image in the think block as a link, never an <img>", () => {
    const { container } = render(<MessageContent content="<think>![a](https://example.com/x.png?q=secret)</think> hi" />)
    expect(container.querySelector("img")).toBeNull()
    expect(container.querySelector("a")?.getAttribute("href")).toBe("https://example.com/x.png?q=secret")
    expect(container.textContent).toContain("hi")
  })

  it("keeps a raw <img> tag in the text from loading", () => {
    const { container } = render(<MessageContent content={'<img src="https://example.com/t.gif">'} />)
    expect(container.querySelector("img")).toBeNull()
  })

  it("keeps the original destination of a linked thumbnail in the think block", () => {
    const { container } = render(
      <MessageContent content="<think>[![Museum](https://example.com/museum.jpg)](https://example.com/visit)</think>" />,
    )
    expect(container.querySelector("img")).toBeNull()
    expect(screen.getAllByRole("link")).toHaveLength(1)
    expect(screen.getByRole("link", { name: "Museum" })).toHaveAttribute("href", "https://example.com/visit")
  })
})

describe("MessageContent footnotes", () => {
  it("links back to the citation in the think block", () => {
    render(<MessageContent content={"<think>Timing varies[^timing].\n\n[^timing]: Allow ten minutes.</think>"} />)
    const citation = screen.getByRole("link", { name: "1" })
    expect(citation.id).not.toBe("")
    expect(citation).toHaveAccessibleDescription("Footnotes")
    const backlink = screen.getByRole("link", { name: "Back to reference 1" })
    expect(backlink).toHaveAttribute("href", `#${citation.id}`)
  })
})

describe("MessageContent code blocks", () => {
  afterEach(() => vi.restoreAllMocks())

  it("copies the code, and says so when the clipboard refuses", async () => {
    const writeText = vi.fn<(text: string) => Promise<void>>()
    vi.spyOn(navigator, "clipboard", "get").mockReturnValue({ writeText } as unknown as Clipboard)
    render(<MessageContent content={"```js\nconst a = 1\n```"} />)

    writeText.mockResolvedValueOnce()
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }))
    expect(await screen.findByRole("button", { name: "Code copied" })).toBeInTheDocument()
    expect(writeText).toHaveBeenLastCalledWith("const a = 1\n")

    writeText.mockRejectedValueOnce(new DOMException("Document is not focused.", "NotAllowedError"))
    fireEvent.click(screen.getByRole("button", { name: "Code copied" }))
    expect(await screen.findByRole("button", { name: "Couldn't copy code" })).toHaveTextContent("Couldn't copy")
  })
})
