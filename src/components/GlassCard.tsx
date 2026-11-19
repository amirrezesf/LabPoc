import type { HTMLAttributes } from 'react';

interface GlassCardProps extends HTMLAttributes<HTMLDivElement> {
  interactive?: boolean;
}

export function GlassCard({
  className = '',
  interactive = false,
  children,
  ...props
}: GlassCardProps) {
  return (
    <div
      className={`lab-glass-card ${interactive ? 'lab-glass-card-interactive' : ''} ${className}`}
      {...props}
    >
      {children}
    </div>
  );
}
