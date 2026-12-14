import { useEffect, useState } from 'react';
import { Image as ImageIcon } from 'lucide-react';
import { apiFetch } from '../utils/apiClient';

interface AuthImageProps {
  src: string;
  alt: string;
  className?: string;
}

export function AuthImage({ src, alt, className = '' }: AuthImageProps) {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setFailed(false);
    setObjectUrl(null);

    if (!src) {
      setFailed(true);
      return;
    }

    if (!src.startsWith('/api/')) {
      setObjectUrl(src);
      return;
    }

    const load = async () => {
      try {
        const res = await apiFetch(src);
        if (!res.ok) throw new Error('Image load failed');
        const blob = await res.blob();
        if (!active) return;
        createdUrl = URL.createObjectURL(blob);
        setObjectUrl(createdUrl);
      } catch {
        if (active) setFailed(true);
      }
    };

    void load();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [src]);

  if (failed || !objectUrl) {
    return (
      <div
        className={`flex items-center justify-center bg-slate-100/80 text-slate-400 ${className}`}
        aria-label={alt}
      >
        <ImageIcon className="h-5 w-5" aria-hidden="true" />
      </div>
    );
  }

  return <img src={objectUrl} alt={alt} className={className} />;
}
