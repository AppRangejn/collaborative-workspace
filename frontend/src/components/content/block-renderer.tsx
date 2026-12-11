import type { Block, InlineMark, TextRun } from '@/lib/api/contracts';

const SAFE_PROTOCOLS = new Set(['http:', 'https:', 'mailto:']);

function safeHref(href: string | undefined): string | undefined {
  if (!href) return undefined;
  try {
    return SAFE_PROTOCOLS.has(new URL(href).protocol) ? href : undefined;
  } catch {
    return undefined;
  }
}

const MARK_WRAPPERS: Record<InlineMark, (children: React.ReactNode) => React.ReactNode> = {
  bold: (children) => <strong>{children}</strong>,
  italic: (children) => <em>{children}</em>,
  strike: (children) => <s>{children}</s>,
  underline: (children) => <u>{children}</u>,
  code: (children) => <code className="rounded bg-zinc-100 px-1 py-0.5 font-mono text-[0.9em]">{children}</code>,
};

function Run({ run }: { run: TextRun }) {
  let node: React.ReactNode = run.text;
  for (const mark of run.marks ?? []) node = MARK_WRAPPERS[mark](node);
  const href = safeHref(run.href);
  if (href) {
    node = (
      <a href={href} rel="noopener noreferrer nofollow" target="_blank" className="text-blue-700 underline underline-offset-2">
        {node}
      </a>
    );
  }
  return <>{node}</>;
}

function Runs({ runs }: { runs: TextRun[] }) {
  return (
    <>
      {runs.map((run, index) => (
        <Run key={index} run={run} />
      ))}
    </>
  );
}

const HEADINGS = {
  1: (children: React.ReactNode, id: string) => <h1 key={id} id={id} className="mt-8 text-3xl font-bold">{children}</h1>,
  2: (children: React.ReactNode, id: string) => <h2 key={id} id={id} className="mt-6 text-2xl font-semibold">{children}</h2>,
  3: (children: React.ReactNode, id: string) => <h3 key={id} id={id} className="mt-5 text-xl font-semibold">{children}</h3>,
} as const;

export function BlockRenderer({ blocks, imageSrc }: { blocks: Block[]; imageSrc: (attachmentId: string) => string }) {
  return (
    <div className="flex flex-col gap-3 text-base leading-7 text-zinc-800">
      {blocks.map((block) => {
        switch (block.type) {
          case 'paragraph':
            return (
              <p key={block.id} id={block.id} className="whitespace-pre-wrap">
                <Runs runs={block.content} />
              </p>
            );
          case 'heading':
            return HEADINGS[block.level](<Runs runs={block.content} />, block.id);
          case 'bulletList':
            return (
              <ul key={block.id} id={block.id} className="flex flex-col gap-1">
                {block.items.map((item, index) => (
                  <li key={index} className="list-disc" style={{ marginLeft: `${1.25 + item.depth * 1.25}rem` }}>
                    <Runs runs={item.content} />
                  </li>
                ))}
              </ul>
            );
          case 'taskList':
            return (
              <ul key={block.id} id={block.id} className="flex flex-col gap-1">
                {block.items.map((item, index) => (
                  <li key={index} className="flex items-start gap-2" style={{ marginLeft: `${item.depth * 1.25}rem` }}>
                    <input type="checkbox" checked={item.checked} readOnly disabled className="mt-1.5" aria-label="Task status" />
                    <span className={item.checked ? 'text-zinc-500 line-through' : undefined}>
                      <Runs runs={item.content} />
                    </span>
                  </li>
                ))}
              </ul>
            );
          case 'codeBlock':
            return (
              <pre key={block.id} id={block.id} className="overflow-x-auto rounded-md bg-zinc-900 p-4 text-sm text-zinc-100">
                <code data-language={block.language ?? undefined}>{block.code}</code>
              </pre>
            );
          case 'image':
            return (
              <figure key={block.id} id={block.id} className="my-2">
                <img src={imageSrc(block.attachmentId)} alt={block.alt} loading="lazy" className="max-w-full rounded-md" />
                {block.alt && <figcaption className="mt-1 text-sm text-zinc-500">{block.alt}</figcaption>}
              </figure>
            );
        }
      })}
    </div>
  );
}
