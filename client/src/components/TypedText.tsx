import React, { useEffect, useState } from 'react';

interface TypedTextProps {
  text: string;
  speedMs?: number;
  reduceMotion?: boolean;
  className?: string;
}

export const TypedText: React.FC<TypedTextProps> = ({
  text,
  speedMs = 14,
  reduceMotion = false,
  className = ''
}) => {
  const [shown, setShown] = useState(reduceMotion ? text : '');

  useEffect(() => {
    if (reduceMotion) {
      setShown(text);
      return;
    }
    setShown('');
    let idx = 0;
    const id = setInterval(() => {
      idx += 2;
      setShown(text.slice(0, idx));
      if (idx >= text.length) {
        clearInterval(id);
      }
    }, speedMs);
    return () => clearInterval(id);
  }, [text, speedMs, reduceMotion]);

  return (
    <span className={className}>
      {shown}
      {shown.length < text.length && (
        <span className="inline-block w-2 h-4 ml-0.5 bg-signal-primary animate-pulse align-middle" aria-hidden="true" />
      )}
    </span>
  );
};
