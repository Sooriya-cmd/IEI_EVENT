import React, { useEffect } from 'react';
import { usePresence } from 'framer-motion';

export type HolographicPopupVariant = 'quest' | 'question' | 'clue' | 'confirm' | 'results';

interface HolographicPopupProps {
  children: React.ReactNode;
  variant?: HolographicPopupVariant;
  reduceMotion?: boolean;
  className?: string;
  role?: React.AriaRole;
  'aria-live'?: 'off' | 'polite' | 'assertive';
  'aria-modal'?: boolean;
  'aria-labelledby'?: string;
}

/**
 * Integrates the Solo Leveling popup materialization CSS animation
 * (`ob-system-popup-motion`, `is-opening`, `is-closing`) with React's
 * AnimatePresence lifecycle without altering any colors, typography, or layout.
 */
export const HolographicPopup: React.FC<HolographicPopupProps> = ({
  children,
  reduceMotion = false,
  className = '',
  role,
  'aria-live': ariaLive,
  'aria-modal': ariaModal,
  'aria-labelledby': ariaLabelledBy
}) => {
  const [isPresent, safeToRemove] = usePresence();

  useEffect(() => {
    if (isPresent) return;
    // Safety fallback in case animationend is skipped (e.g. reduced motion or headless DOM)
    const fallback = setTimeout(() => safeToRemove(), reduceMotion ? 20 : 340);
    return () => clearTimeout(fallback);
  }, [isPresent, safeToRemove, reduceMotion]);

  const handleAnimationEnd = (e: React.AnimationEvent<HTMLDivElement>) => {
    if (!isPresent && e.animationName === 'obSystemPopupClose') {
      safeToRemove();
    }
  };

  return (
    <div
      role={role}
      aria-live={ariaLive}
      aria-modal={ariaModal}
      aria-labelledby={ariaLabelledBy}
      onAnimationEnd={handleAnimationEnd}
      className={`ob-system-popup-motion ${isPresent ? 'is-opening' : 'is-closing'} ${className}`}
    >
      {children}
    </div>
  );
};

interface HolographicRevealProps {
  children: React.ReactNode;
  step?: 0 | 1 | 2;
  reduceMotion?: boolean;
  className?: string;
}

/**
 * Preserves sequential reveal hook inside popup content wrappers without altering layout.
 */
export const HolographicReveal: React.FC<HolographicRevealProps> = ({ children, className = '' }) => {
  return <div className={`ob-system-popup-content ${className}`}>{children}</div>;
};
