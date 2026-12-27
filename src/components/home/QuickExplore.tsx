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
  comfortable: 'gap-5',
  spacious: 'gap-7',
} as const;

const HEIGHT_CLASSES = {
  compact: 'min-h-[190px] sm:min-h-[210px]',
  standard: 'min-h-[240px] sm:min-h-[270px]',
  tall: 'min-h-[300px] sm:min-h-[340px]',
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
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-black"
        style={{ opacity: card.imageUrl ? card.overlayOpacity / 100 : 0 }}
      />
      <div
        className="relative z-10 flex h-full flex-col justify-between p-6 sm:p-7"
        style={{ color: card.textColor }}
      >
        <div>
          <h3 className="max-w-[85%] text-2xl font-extrabold leading-tight sm:text-[28px]">
            {card.title}
          </h3>
          {card.subtitle && (
            <p className="mt-2 max-w-[85%] text-sm leading-relaxed opacity-90">{card.subtitle}</p>
          )}
        </div>
        {section.showButton && card.buttonText && (
          <span className="mt-10 inline-flex items-center gap-2 text-sm font-bold">
            {card.buttonText}
            <ArrowRight className="h-4 w-4 transition-transform group-hover:translate-x-1" />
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
    <section className="mx-auto max-w-7xl px-4 py-12 sm:py-14 lg:px-5 xl:px-6">
      {(section.heading || section.subheading) && (
        <div className="mb-7">
          {section.heading && (
            <h2 className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white sm:text-4xl">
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
            section.rounded ? 'rounded-2xl' : 'rounded-none'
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
