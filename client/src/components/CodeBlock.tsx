import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface CodeBlockProps {
  code: string;
  lang?: string;
}

export const CodeBlock: React.FC<CodeBlockProps> = ({ code, lang }) => {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // ignore clipboard errors
    }
  };

  return (
    <div className="my-2 border border-ink-muted/25 bg-void/90 overflow-hidden">
      <div className="flex items-center justify-between px-3 py-2 border-b border-ink-muted/20 bg-elevated/60 text-xs text-ink-secondary">
        <span>{lang || 'Snippet'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1.5 px-2 py-0.5 text-xs text-signal-secondary hover:text-signal-primary transition-colors"
          aria-label="Copy code snippet"
        >
          {copied ? <Check className="w-4 h-4" strokeWidth={1.5} /> : <Copy className="w-4 h-4" strokeWidth={1.5} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 overflow-x-auto text-sm sm:text-[15px] leading-relaxed text-[#f1f5f9] font-mono">
        <code>{code}</code>
      </pre>
    </div>
  );
};

/**
 * Safely renders prompt text containing fenced ```code``` blocks and inline `code`
 * without ever using dangerouslySetInnerHTML.
 */
export const PromptRenderer: React.FC<{ text: string }> = ({ text }) => {
  const parts = text.split(/```(\w*)\n([\s\S]*?)```/g);
  const elements: React.ReactNode[] = [];

  for (let i = 0; i < parts.length; i += 3) {
    const prose = parts[i];
    if (prose) {
      const inlineTokens = prose.split(/(`[^`]+`)/g);
      elements.push(
        <p key={`p-${i}`} className="text-base sm:text-[17px] leading-[1.65] font-sans text-[#f1f5f9] whitespace-pre-wrap">
          {inlineTokens.map((tok, idx) =>
            tok.startsWith('`') && tok.endsWith('`') ? (
              <code
                key={idx}
                className="px-1.5 py-0.5 mx-0.5 bg-void border border-signal-secondary/35 text-signal-secondary font-mono text-sm sm:text-[15px]"
              >
                {tok.slice(1, -1)}
              </code>
            ) : (
              <React.Fragment key={idx}>{tok}</React.Fragment>
            )
          )}
        </p>
      );
    }
    if (i + 2 < parts.length) {
      elements.push(<CodeBlock key={`c-${i}`} lang={parts[i + 1]} code={parts[i + 2].replace(/\n$/, '')} />);
    }
  }

  return <div className="space-y-2">{elements}</div>;
};
