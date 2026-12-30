import Image from 'next/image';
import { canOptimizeImageSrc } from '@/lib/image-hosts';

interface Props {
  src: string;
  alt: string;
  /** Omit both and pass `fill` for absolutely-positioned cover images. */
  width?: number;
  height?: number;
  fill?: boolean;
  sizes?: string;
  className?: string;
  /** LCP image only (hero first slide, product main photo, offer cover). */
  priority?: boolean;
  loading?: 'lazy' | 'eager';
  quality?: number;
}

// One shared 1x1 slate-200 PNG (~90 bytes inline) as the blur placeholder for
// every image: no per-image DB column or build-time generation, and the
// card/banner containers already reserve the aspect box, so this only softens
// the empty-box flash while the real image streams in.
const BLUR_DATA_URL =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGN49OIDAAVqAru/zcVKAAAAAElFTkSuQmCC';

/**
 * next/image with the store's fallbacks: data: URIs, SVGs and any
 * external URL whose host is not on the IMAGE_HOSTS allowlist cannot go
 * through the optimizer (next/image throws "hostname is not configured"
 * and crashes the page), so they keep a plain <img> — unoptimized but
 * visible. Everything else gets resized WebP variants instead of the
 * multi-MB original upload. The allowlist check mirrors next.config.ts
 * via NEXT_PUBLIC_IMAGE_HOSTS; see src/lib/image-hosts.ts.
 *
 * Defaults tuned for the laptop host: quality 75 (one quality everywhere =
 * one optimizer cache variant per width), lazy unless `priority`, and a
 * shared blur placeholder on larger images only (thumbs/logos load fast
 * enough that a grey flash would look worse than nothing).
 */
export default function OptimizedImage({
  src,
  alt,
  width,
  height,
  fill,
  sizes,
  className,
  priority,
  loading = 'lazy',
  quality = 75,
}: Props) {
  if (!src || !src.trim()) {
    // Empty DB image value: keep the reserved box, render nothing.
    return (
      <span
        role="img"
        aria-label={alt}
        className={className}
        style={
          fill
            ? { position: 'absolute', inset: 0, width: '100%', height: '100%' }
            : { display: 'inline-block', width, height }
        }
      />
    );
  }
  if (!canOptimizeImageSrc(src, process.env.NEXT_PUBLIC_IMAGE_HOSTS)) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={alt}
        width={fill ? undefined : width}
        height={fill ? undefined : height}
        className={className}
        style={
          fill
            ? { position: 'absolute', inset: 0, width: '100%', height: '100%' }
            : undefined
        }
        loading={priority ? 'eager' : loading}
        referrerPolicy="no-referrer"
        fetchPriority={priority ? 'high' : undefined}
        decoding="async"
      />
    );
  }
  const showBlur = fill || (width ?? 0) >= 200;
  return (
    <Image
      src={src}
      alt={alt}
      width={fill ? undefined : width}
      height={fill ? undefined : height}
      fill={fill}
      sizes={sizes}
      className={className}
      quality={quality}
      priority={priority}
      loading={priority ? undefined : loading}
      placeholder={showBlur ? 'blur' : undefined}
      blurDataURL={showBlur ? BLUR_DATA_URL : undefined}
    />
  );
}
