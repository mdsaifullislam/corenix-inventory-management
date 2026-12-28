export interface ProductAd { enabled: boolean; imageUrl: string; linkUrl: string; alt: string; }
export function parseProductAds(raw: string | undefined, legacy?: {enabled:string;imageUrl:string;linkUrl:string;alt:string}): ProductAd[] {
  try {
    const parsed = JSON.parse(raw || '[]');
    if (Array.isArray(parsed)) {
      const ads = parsed.slice(0,10).map((a:any)=>({
        enabled: a?.enabled !== false,
        imageUrl: String(a?.imageUrl || a?.image_url || '').trim(),
        linkUrl: String(a?.linkUrl || a?.link_url || '').trim(),
        alt: String(a?.alt || '').trim(),
      })).filter((a:ProductAd)=>a.imageUrl);
      if (ads.length) return ads;
    }
  } catch {}
  if (legacy?.imageUrl?.trim()) return [{enabled:legacy.enabled!=='0',imageUrl:legacy.imageUrl.trim(),linkUrl:legacy.linkUrl.trim(),alt:legacy.alt.trim()}];
  return [];
}
export function visibleProductAds(raw:string|undefined, legacy?:{enabled:string;imageUrl:string;linkUrl:string;alt:string}) {
  return parseProductAds(raw,legacy).filter(a=>a.enabled && a.imageUrl);
}
