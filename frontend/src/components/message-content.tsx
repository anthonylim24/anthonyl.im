import { createContext, isValidElement, memo, useContext, useEffect, useRef, useState } from "react";
import ReactMarkdown, { type Components } from "react-markdown";
import remarkGfm from "remark-gfm";
import rehypeHighlight from "rehype-highlight";
import { Check, Copy, ImageIcon } from "lucide-react";
import { sx } from "@/styles/merge";
import { messageContent } from "@/styles/messageContent.stylex";
import { chatbot } from "@/styles/chatbot.stylex";

interface MessageContentProps {
  content: string;
  isStreaming?: boolean;
}

// Hoisted plugin arrays — prevents ReactMarkdown from treating them as new props
const remarkPlugins = [remarkGfm];
const rehypePlugins = [rehypeHighlight];

const THINK_REGEX = /^<think>([\s\S]*?)<\/think>\s*([\s\S]*)$/;
const CODE_DOTS = ["#FF7E6B", "#FFD978", "#9EE6C8"];

/** Fenced code: candy-coloured card with a language tab and a copy button. */
function CodeBlock({ children }: { children?: React.ReactNode }) {
  const preRef = useRef<HTMLPreElement>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const resetTimer = useRef(0);
  useEffect(() => () => window.clearTimeout(resetTimer.current), []);
  const className = isValidElement<{ className?: string }>(children) ? (children.props.className ?? "") : "";
  const lang = /language-([\w+-]+)/.exec(className)?.[1] ?? "code";
  const show = (next: "copied" | "failed") => {
    setCopyState(next);
    window.clearTimeout(resetTimer.current);
    resetTimer.current = window.setTimeout(() => setCopyState("idle"), 1600);
  };
  const copy = () => {
    const text = preRef.current?.textContent ?? "";
    // No clipboard outside a secure context, and the browser may refuse (permission, an unfocused page).
    const writing = navigator.clipboard?.writeText(text) ?? Promise.reject(new Error("no clipboard"));
    writing.then(
      () => show("copied"),
      () => show("failed"),
    );
  };
  const copied = copyState === "copied";
  return (
    <div {...sx(messageContent.codeWrap, "lim-code")}>
      <div {...sx(messageContent.codeBar)}>
        {CODE_DOTS.map((c) => (
          <span key={c} {...sx(messageContent.codeDot)} style={{ backgroundColor: c }} aria-hidden="true" />
        ))}
        <span {...sx(messageContent.codeLang)}>{lang}</span>
        <button
          type="button"
          onClick={copy}
          {...sx(messageContent.codeCopy)}
          aria-label={copied ? "Code copied" : copyState === "failed" ? "Couldn't copy code" : "Copy code"}
        >
          {copied ? <Check size={14} aria-hidden="true" /> : <Copy size={14} aria-hidden="true" />}
          {copied ? "Copied" : copyState === "failed" ? "Couldn't copy" : "Copy"}
        </button>
      </div>
      <pre ref={preRef} {...sx(messageContent.pre)}>
        {children}
      </pre>
    </div>
  );
}

// Hoisted ReactMarkdown components — stable reference, uses CSS vars for theming
const markdownComponents = {
  p: ({ children }: { children?: React.ReactNode }) => <p {...sx(messageContent.paragraph)}>{children}</p>,
  a: ({ href, children }: { href?: string; children?: React.ReactNode }) => (
    <a href={href} target="_blank" rel="noopener noreferrer" {...sx(messageContent.link)}>
      {children}
    </a>
  ),
  strong: ({ children }: { children?: React.ReactNode }) => <strong {...sx(messageContent.strong)}>{children}</strong>,
  em: ({ children }: { children?: React.ReactNode }) => <em {...sx(messageContent.em)}>{children}</em>,
  code: ({ className, children, ...props }: { className?: string; children?: React.ReactNode }) => {
    if (!className) {
      return (
        <code {...sx(messageContent.inlineCode)} {...props}>
          {children}
        </code>
      );
    }
    return (
      <code {...sx(messageContent.blockCode, className)} {...props}>
        {children}
      </code>
    );
  },
  pre: CodeBlock,
  ul: ({ children }: { children?: React.ReactNode }) => <ul {...sx(messageContent.ul)}>{children}</ul>,
  ol: ({ children }: { children?: React.ReactNode }) => <ol {...sx(messageContent.ol)}>{children}</ol>,
  li: ({ children }: { children?: React.ReactNode }) => <li {...sx(messageContent.li)}>{children}</li>,
  blockquote: ({ children }: { children?: React.ReactNode }) => (
    <blockquote {...sx(messageContent.blockquote)}>{children}</blockquote>
  ),
  h1: ({ children }: { children?: React.ReactNode }) => <h1 {...sx(messageContent.h1)}>{children}</h1>,
  h2: ({ children }: { children?: React.ReactNode }) => <h2 {...sx(messageContent.h2)}>{children}</h2>,
  h3: ({ children }: { children?: React.ReactNode }) => <h3 {...sx(messageContent.h3)}>{children}</h3>,
  h4: ({ children }: { children?: React.ReactNode }) => <h4 {...sx(messageContent.h4)}>{children}</h4>,
  table: ({ children }: { children?: React.ReactNode }) => (
    <div {...sx(messageContent.tableWrap)}>
      <table {...sx(messageContent.table)}>{children}</table>
    </div>
  ),
  thead: ({ children }: { children?: React.ReactNode }) => <thead {...sx(messageContent.thead)}>{children}</thead>,
  tbody: ({ children }: { children?: React.ReactNode }) => <tbody>{children}</tbody>,
  th: ({ children }: { children?: React.ReactNode }) => <th {...sx(messageContent.th)}>{children}</th>,
  td: ({ children }: { children?: React.ReactNode }) => <td {...sx(messageContent.td)}>{children}</td>,
  hr: () => <hr {...sx(messageContent.hr)} />,
  // The model writes this text, and a prompt can steer it: an <img> would make
  // the visitor's browser fetch any host the model names, with whatever it put
  // in the query string, without a click. So an image is only ever a link.
  img: ({ src, alt }: { src?: string | Blob; alt?: string }) => {
    const label = alt?.trim() || "image";
    const href = typeof src === "string" && /^https?:\/\//i.test(src) ? src : null;
    return href ? (
      <a href={href} target="_blank" rel="noopener noreferrer nofollow" {...sx(messageContent.link, messageContent.imageLink)}>
        <ImageIcon size={14} aria-hidden="true" />
        {label}
      </a>
    ) : (
      <span>{label}</span>
    );
  },
};

const InThinkLink = createContext(false);
const thinkComponents: Components = {
  a: function ThinkLink({ children, ...props }) {
    delete props.node;
    return <a {...props}><InThinkLink.Provider value>{children}</InThinkLink.Provider></a>;
  },
  img: function ThinkImage({ src, alt }) {
    const insideLink = useContext(InThinkLink);
    return insideLink ? <span>{alt?.trim() || "image"}</span> : <markdownComponents.img src={src} alt={alt} />;
  },
};

/**
 * One reply as markdown. Memoised: while a reply streams, only that reply's
 * markdown is parsed again, not the whole conversation's.
 */
const MessageContent = memo(function MessageContent({ content, isStreaming = false }: MessageContentProps) {
  const thinkMatch = content.match(THINK_REGEX);
  const thinkContent = thinkMatch ? thinkMatch[1] : "";
  const mainContent = thinkMatch ? thinkMatch[2] : content;

  return (
    <div {...sx("message-content")}>
      {thinkContent.trim() && (
        <div {...sx(messageContent.thinkBlock)}>
          <ReactMarkdown remarkPlugins={remarkPlugins} components={thinkComponents}>
            {thinkContent.trim()}
          </ReactMarkdown>
        </div>
      )}
      <div {...sx(messageContent.body)}>
        <ReactMarkdown remarkPlugins={remarkPlugins} rehypePlugins={rehypePlugins} components={markdownComponents}>
          {mainContent}
        </ReactMarkdown>
        {isStreaming && <span {...sx(chatbot.caret)} aria-hidden="true" />}
      </div>
    </div>
  );
});

export default MessageContent;
