import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import OptimizedImage from '@/components/OptimizedImage';
import {
  quickExploreMosaicSlot,
  type QuickExploreCard,
  type QuickExploreMosaicSlot,
  type QuickExploreSectionConfig,
} from '@/lib/quick-explore-shared';

const DESKTOP_COLUMNS: Record<number, string> = {
  2: 'lg:grid-cols-2',
  3: 'lg:grid-cols-3',
  4: 'lg:grid-cols-4',
  5: 'lg:grid-cols-5',
};

const MOBILE_COLUMNS: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
};

const GAP_CLASSES = {
  compact: 'gap-3',
  comfortable: 'gap-[18px]',
  spacious: 'gap-7',
} as const;

const HEIGHT_CLASSES = {
  compact: 'min-h-[170px] sm:min-h-[190px]',
  standard: 'min-h-[205px] sm:min-h-[220px] lg:min-h-[238px]',
  tall: 'min-h-[260px] sm:min-h-[300px]',
} as const;

/**
 * Exact 2 + 1 + 2 mosaic placement.
 *
 * Desktop (lg+): left column has two stacked cards, the middle card spans
 * both rows, and the right column has two stacked cards.
 * Mobile/tablet: the left/right top cards form the first pair, the middle
 * card is full width, then the left/right bottom cards form the last pair.
 *
 * Placement is by visible-card order and deliberately ignores the saved
 * desktop/mobile column counts and per-card size in mosaic mode; those
 * settings remain available to the grid and carousel layouts.
 */
const MOSAIC_PLACEMENT_CLASSES: Record<QuickExploreMosaicSlot, string> = {
  'left-top': 'col-start-1 row-start-1 lg:col-start-1 lg:row-start-1',
  'middle-tall':
    'col-span-2 row-start-2 lg:col-span-1 lg:col-start-2 lg:row-span-2 lg:row-start-1',
  'right-top': 'col-start-2 row-start-1 lg:col-start-3 lg:row-start-1',
  'left-bottom': 'col-start-1 row-start-3 lg:col-start-1 lg:row-start-2',
  'right-bottom': 'col-start-2 row-start-3 lg:col-start-3 lg:row-start-2',
};

const MOSAIC_SIDE_HEIGHT_CLASSES = {
  compact: 'min-h-[150px] sm:min-h-[175px] lg:min-h-[190px]',
  standard: 'min-h-[170px] sm:min-h-[205px] lg:min-h-[238px]',
  tall: 'min-h-[205px] sm:min-h-[240px] lg:min-h-[300px]',
} as const;

const MOSAIC_MIDDLE_HEIGHT_CLASSES = {
  compact: 'min-h-[205px] sm:min-h-[235px] lg:min-h-0',
  standard: 'min-h-[240px] sm:min-h-[280px] lg:min-h-0',
  tall: 'min-h-[300px] sm:min-h-[340px] lg:min-h-0',
} as const;

const IMAGE_POSITION_CLASSES = {
  center: 'object-center',
  top: 'object-top',
  bottom: 'object-bottom',
  left: 'object-left',
  right: 'object-right',
} as const;

function sizeClasses(card: QuickExploreCard, section: QuickExploreSectionConfig): string {
  if (section.layout === 'carousel') {
    return card.size === 'wide' || card.size === 'large'
      ? 'w-[88%] sm:w-[62%] lg:w-[48%]'
      : 'w-[88%] sm:w-[46%] lg:w-[32%]';
  }
  if (section.layout === 'grid') {
    return card.size === 'wide' || card.size === 'large' ? 'sm:col-span-2' : '';
  }
  switch (card.size) {
    case 'wide':
      return 'sm:col-span-2';
    case 'tall':
      return 'lg:row-span-2';
    case 'large':
      return 'sm:col-span-2 lg:row-span-2';
    default:
      return '';
  }
}

/**
 * `sizes` matched to the card's real rendered width per layout, so the
 * optimizer variant is not a step too large. The old fixed values assumed
 * a 3-column desktop grid and a 1-column phone: with Admin columns=5 (or
 * mobileColumns=2, or a carousel card) every image over-fetched.
 * Container is max-w-7xl with px-4/lg:px-5/xl:px-6, so content caps at
 * ~1232px; grid is mobileColumns -> sm:2 -> lg:columns, wide/large cards
 * span 2 from sm up; carousel cards are 88%/46%/32% (wide 62%/48%).
 */
function cardImageSizes(card: QuickExploreCard, section: QuickExploreSectionConfig): string {
  const wide = card.size === 'wide' || card.size === 'large';
  if (section.layout === 'carousel') {
    return wide
      ? '(max-width: 640px) 88vw, (max-width: 1024px) 62vw, 600px'
      : '(max-width: 640px) 88vw, (max-width: 1024px) 46vw, 400px';
  }
  const mobile = section.mobileColumns === 2 ? '50vw' : '100vw';
  const tablet = wide ? '100vw' : '50vw';
  const desktopPx = Math.min(1232, Math.ceil((1232 / section.columns) * (wide ? 2 : 1)) + 16);
  return `(max-width: 640px) ${mobile}, (max-width: 1024px) ${tablet}, ${desktopPx}px`;
}

function CardContent({
  card,
  section,
  imageSizes,
}: {
  card: QuickExploreCard;
  section: QuickExploreSectionConfig;
  imageSizes?: string;
}) {
  return (
    <>
      {card.imageUrl && (
        // OptimizedImage already falls back to a plain <img> for hosts
        // outside the next/image allowlist (canOptimizeImageSrc), so
        // routing every URL through it keeps the crash-free behaviour
        // while allowlisted catalogue hosts (the usual category-product
        // image source) get resized WebP instead of the full original.
        <OptimizedImage
          src={card.imageUrl}
          alt={card.imageAlt || card.title}
          fill
          sizes={imageSizes || cardImageSizes(card, section)}
          className={`object-cover transition-transform duration-300 group-hover:scale-[1.03] ${IMAGE_POSITION_CLASSES[card.imagePosition]}`}
        />
      )}
      {card.imageUrl && (
        <div
          aria-hidden="true"
          className="absolute inset-0"
          style={{
            // Reference look: near-black behind the title on the left,
            // fading out so the photo shows on the right. The admin
            // overlay slider scales the whole gradient.
            background: `linear-gradient(90deg, rgba(0,0,0,${Math.min(0.96, (card.overlayOpacity / 100) * 2.1)}) 0%, rgba(0,0,0,${(card.overlayOpacity / 100) * 1.25}) 42%, rgba(0,0,0,${(card.overlayOpacity / 100) * 0.35}) 78%, rgba(0,0,0,${(card.overlayOpacity / 100) * 0.18}) 100%)`,
          }}
        />
      )}
      <div
        className="relative z-10 flex h-full flex-col justify-between p-4 sm:p-6 lg:p-7"
        style={{ color: card.textColor }}
      >
        <div>
          <h3 className="max-w-[92%] text-lg font-bold leading-snug tracking-[-0.01em] sm:max-w-[85%] sm:text-[22px] lg:text-2xl">
            {card.title}
          </h3>
          {card.subtitle && (
            <p className="mt-2 max-w-[92%] text-xs leading-relaxed opacity-90 sm:max-w-[85%] sm:text-sm">
              {card.subtitle}
            </p>
          )}
        </div>
        {section.showButton && card.buttonText && (
          <span className="mt-6 inline-flex items-center gap-2 text-xs font-bold leading-none sm:gap-2.5 sm:text-[13px] lg:mt-10">
            {card.buttonText}
            <ArrowRight className="h-3.5 w-[18px] transition-transform group-hover:translate-x-1" strokeWidth={2.4} />
          </span>
        )}
      </div>
    </>
  );
}

export default function QuickExplore({
  section,
  cards,
}: {
  section: QuickExploreSectionConfig;
  cards: QuickExploreCard[];
}) {
  const visibleCards = cards.filter((card) => card.isActive && card.title);
  if (!section.enabled || visibleCards.length === 0) return null;

  const containerClass =
    section.layout === 'carousel'
      ? `flex snap-x snap-mandatory overflow-x-auto pb-3 ${GAP_CLASSES[section.gap]}`
      : `grid grid-flow-dense ${MOBILE_COLUMNS[section.mobileColumns] || MOBILE_COLUMNS[1]} sm:grid-cols-2 ${DESKTOP_COLUMNS[section.columns] || DESKTOP_COLUMNS[3]} ${GAP_CLASSES[section.gap]}`;

  const renderCard = (
    card: QuickExploreCard,
    index: number,
    placementClass = '',
    heightClass: string = HEIGHT_CLASSES[section.cardHeight],
    imageSizes?: string
  ) => {
    const className = `group relative block shrink-0 snap-start overflow-hidden ${
      section.rounded ? 'rounded-[14px]' : 'rounded-none'
    } ${heightClass} ${placementClass}`;
    const style = { backgroundColor: card.backgroundColor };
    const key = card.id ?? `${card.title}-${index}`;
    const content = <CardContent card={card} section={section} imageSizes={imageSizes} />;
    if (!card.linkUrl) {
      return (
        <article key={key} className={className} style={style}>
          {content}
        </article>
      );
    }
    if (/^https?:\/\//i.test(card.linkUrl)) {
      return (
        <a
          key={key}
          href={card.linkUrl}
          target="_blank"
          rel="noreferrer"
          className={className}
          style={style}
        >
          {content}
        </a>
      );
    }
    return (
      <Link key={key} href={card.linkUrl} className={className} style={style}>
        {content}
      </Link>
    );
  };

  // Chunking into groups of five keeps explicit row placement local to
  // each 2 + 1 + 2 block, however many cards the admin adds.
  const mosaicGroups: QuickExploreCard[][] = [];
  if (section.layout === 'mosaic') {
    for (let index = 0; index < visibleCards.length; index += 5) {
      mosaicGroups.push(visibleCards.slice(index, index + 5));
    }
  }

  return (
    <section className="mx-auto max-w-7xl px-4 py-10 sm:py-12 lg:px-5 xl:px-6">
      {(section.heading || section.subheading) && (
        <div className="mb-6 sm:mb-7">
          {section.heading && (
            <h2 className="text-[28px] font-bold leading-tight tracking-[-0.01em] text-slate-900 dark:text-white sm:text-[32px]">
              {section.heading}
            </h2>
          )}
          {section.subheading && (
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-slate-500 dark:text-slate-400">
              {section.subheading}
            </p>
          )}
        </div>
      )}

      {section.layout === 'mosaic' ? (
        <div className={`flex flex-col ${GAP_CLASSES[section.gap]}`}>
          {mosaicGroups.map((group, groupIndex) => (
            <div
              key={`quick-explore-mosaic-${groupIndex}`}
              className={`grid grid-cols-2 lg:grid-cols-3 lg:grid-rows-2 ${GAP_CLASSES[section.gap]}`}
            >
              {group.map((card, slotIndex) => {
                const index = groupIndex * 5 + slotIndex;
                const slot = quickExploreMosaicSlot(slotIndex);
                const isMiddle = slot === 'middle-tall';
                return renderCard(
                  card,
                  index,
                  MOSAIC_PLACEMENT_CLASSES[slot],
                  isMiddle
                    ? MOSAIC_MIDDLE_HEIGHT_CLASSES[section.cardHeight]
                    : MOSAIC_SIDE_HEIGHT_CLASSES[section.cardHeight],
                  isMiddle
                    ? '(max-width: 1024px) 100vw, 410px'
                    : '(max-width: 1024px) 50vw, 410px'
                );
              })}
            </div>
          ))}
        </div>
      ) : (
        <div className={containerClass}>
          {visibleCards.map((card, index) =>
            renderCard(card, index, sizeClasses(card, section))
          )}
        </div>
      )}
    </section>
  );
}
