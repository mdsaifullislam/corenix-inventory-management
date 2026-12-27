import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import OptimizedImage from '@/components/OptimizedImage';
import type {
  QuickExploreCard,
  QuickExploreSectionConfig,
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

function CardContent({
  card,
  section,
}: {
  card: QuickExploreCard;
  section: QuickExploreSectionConfig;
}) {
  return (
    <>
      {card.imageUrl &&
        (/^https?:\/\//i.test(card.imageUrl) ? (
          // Admin-pasted/category product images can live on hosts outside
          // the next/image allowlist; a plain img cannot crash the homepage.
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={card.imageUrl}
            alt={card.imageAlt || card.title}
            loading="lazy"
            decoding="async"
            className={`absolute inset-0 h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03] ${IMAGE_POSITION_CLASSES[card.imagePosition]}`}
          />
        ) : (
          <OptimizedImage
            src={card.imageUrl}
            alt={card.imageAlt || card.title}
            fill
            sizes={
              card.size === 'wide' || card.size === 'large'
                ? '(max-width: 640px) 100vw, (max-width: 1024px) 66vw, 850px'
                : '(max-width: 640px) 100vw, (max-width: 1024px) 50vw, 430px'
            }
            className={`object-cover transition-transform duration-300 group-hover:scale-[1.03] ${IMAGE_POSITION_CLASSES[card.imagePosition]}`}
          />
        ))}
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
        className="relative z-10 flex h-full flex-col justify-between p-6 lg:p-7"
        style={{ color: card.textColor }}
      >
        <div>
          <h3 className="max-w-[85%] text-[22px] font-bold leading-snug tracking-[-0.01em] sm:text-2xl">
            {card.title}
          </h3>
          {card.subtitle && (
            <p className="mt-2 max-w-[85%] text-sm leading-relaxed opacity-90">{card.subtitle}</p>
          )}
        </div>
        {section.showButton && card.buttonText && (
          <span className="mt-10 inline-flex items-center gap-2.5 text-[13px] font-bold leading-none">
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

      <div className={containerClass}>
        {visibleCards.map((card, index) => {
          const className = `group relative block shrink-0 snap-start overflow-hidden ${
            section.rounded ? 'rounded-[14px]' : 'rounded-none'
          } ${HEIGHT_CLASSES[section.cardHeight]} ${sizeClasses(card, section)}`;
          const style = { backgroundColor: card.backgroundColor };
          const key = card.id ?? `${card.title}-${index}`;
          if (!card.linkUrl) {
            return (
              <article key={key} className={className} style={style}>
                <CardContent card={card} section={section} />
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
                <CardContent card={card} section={section} />
              </a>
            );
          }
          return (
            <Link key={key} href={card.linkUrl} className={className} style={style}>
              <CardContent card={card} section={section} />
            </Link>
          );
        })}
      </div>
    </section>
  );
}
