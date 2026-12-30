import { Fragment } from 'react';

/** The assistant's few text marks: **bold**, _italic_, "---" for a line, and line breaks. Nothing is read as HTML. */
export function BotText({ text }: { text: string }) {
  return (
    <>
      {text.trim().split('\n').map((line, row) => line.trim() === '---'
        ? <hr key={row} style={{ border: 0, borderTop: '1px solid var(--bd)', margin: '4px 0' }} />
        : (
          <div key={row} style={{ minHeight: line ? undefined : 8 }}>
            {line.split(/(\*\*[^*]+\*\*|(?<!\w)_[^_]+_(?!\w))/).map((part, n) => {
              if (/^\*\*.+\*\*$/.test(part)) return <strong key={n}>{part.slice(2, -2)}</strong>;
              if (/^_.+_$/.test(part)) return <em key={n}>{part.slice(1, -1)}</em>;
              return <Fragment key={n}>{part}</Fragment>;
            })}
          </div>
        ))}
    </>
  );
}
