import React, { useEffect, useRef } from 'react';

interface Props {
  reduceMotion: boolean;
}

export const MatrixRainCanvas: React.FC<Props> = ({ reduceMotion }) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    if (reduceMotion) return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let animId = 0;
    let width = (canvas.width = window.innerWidth);
    let height = (canvas.height = window.innerHeight);
    const fontSize = 14;
    let columns = Math.ceil(width / fontSize);
    let drops = new Array<number>(columns).fill(0).map(() => Math.random() * -40);
    const chars = '01ABCDEF#$%*@';

    const onResize = () => {
      width = canvas.width = window.innerWidth;
      height = canvas.height = window.innerHeight;
      columns = Math.ceil(width / fontSize);
      drops = new Array<number>(columns).fill(0).map(() => Math.random() * -40);
    };

    window.addEventListener('resize', onResize);

    let lastDraw = 0;
    const draw = (ts: number) => {
      if (document.hidden) {
        animId = requestAnimationFrame(draw);
        return;
      }
      if (ts - lastDraw > 55) {
        lastDraw = ts;
        ctx.fillStyle = 'rgba(10, 14, 26, 0.16)';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = 'rgba(0, 255, 156, 0.14)';
        ctx.font = `${fontSize}px "JetBrains Mono", monospace`;

        for (let i = 0; i < drops.length; i++) {
          const text = chars[Math.floor(Math.random() * chars.length)];
          ctx.fillText(text, i * fontSize, drops[i] * fontSize);
          if (drops[i] * fontSize > height && Math.random() > 0.975) {
            drops[i] = 0;
          }
          drops[i] += 1;
        }
      }
      animId = requestAnimationFrame(draw);
    };

    animId = requestAnimationFrame(draw);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener('resize', onResize);
    };
  }, [reduceMotion]);

  if (reduceMotion) return null;

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className="fixed inset-0 z-0 pointer-events-none opacity-60"
    />
  );
};
