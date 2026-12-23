import Image from 'next/image';

interface Props {
  src: string;
  alt: string;
  width: number;
  height: number;
  sizes?: string;
  className?: string;
  priority?: boolean;
  loading?: 'lazy' | 'eager';
}

/**
 * next/image with the store's fallbacks: data: URIs and SVGs cannot go
 * through the optimizer, so they keep a plain <img>. Everything else gets
 * resized WebP variants instead of the multi-MB original upload.
 */
export default function OptimizedImage({
  src,
  alt,
  width,
  height,
  sizes,
  className,
  priority,
  loading = 'lazy',
}: Props) {
  const isSvg = /\.svg(\?|$)/i.test(src);
  if (src.startsWith('data:') || isSvg) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={src}
        alt={alt}
        width={width}
        height={height}
        className={className}
        loading={priority ? 'eager' : loading}
        decoding="async"
      />
    );
  }
  return (
    <Image
      src={src}
      alt={alt}
      width={width}
      height={height}
      sizes={sizes}
      className={className}
      priority={priority}
      loading={priority ? undefined : loading}
    />
  );
}
