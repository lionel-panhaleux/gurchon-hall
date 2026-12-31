import { useEffect, useRef } from "react";

/** La photo d'un scan, ou une place vide quand sa durée de garde est passée. */
export function ScanPhoto({ photo, alt, className }: { photo: Blob | null; alt: string; className: string }) {
  const ref = useRef<HTMLImageElement>(null);
  // L'adresse se pose hors du rendu : elle se libère avec l'image, sans état de plus.
  useEffect(() => {
    if (!photo || !ref.current) return;
    const url = URL.createObjectURL(photo);
    ref.current.src = url;
    return () => URL.revokeObjectURL(url);
  }, [photo]);
  if (!photo) return <span className={`${className} scan-photo--gone`}>Photo supprimée</span>;
  return <img ref={ref} className={className} alt={alt} data-testid="scan-photo" />;
}
