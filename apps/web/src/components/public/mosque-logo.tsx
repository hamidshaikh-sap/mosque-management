'use client';
import { useState } from 'react';

/**
 * The mosque's own logo, beside its name. The name says who it is, so the image is not read out.
 * A screen that has lost its connection keeps its times; a logo it cannot load simply goes.
 */
export function MosqueLogo({ src, className }: { src: string | null; className: string }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) return null;
  return (
    <img
      src={src}
      alt=""
      className={`shrink-0 object-contain ${className}`}
      onError={() => setFailed(true)}
    />
  );
}
