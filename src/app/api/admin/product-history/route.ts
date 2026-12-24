import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { getProductHistory, searchHistoryProducts } from '@/lib/product-history';

export const dynamic = 'force-dynamic';

/**
 * Staff-only Product History (advanced search).
 *   ?q=<name|sku|model|serial>            -> matching products
 *   ?productId=<id>&type=&from=&to=&branchId=&party=&serial=
 *                                          -> full timeline for one product
 */
export async function GET(req: NextRequest) {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  try {
    const sp = req.nextUrl.searchParams;
    const productId = Number(sp.get('productId'));
    if (productId > 0) {
      const detail = await getProductHistory(productId, {
        type: sp.get('type'),
        from: sp.get('from'),
        to: sp.get('to'),
        branchId: sp.get('branchId'),
        party: sp.get('party'),
        serial: sp.get('serial'),
      });
      if (!detail) {
        return NextResponse.json({ success: false, error: 'Product not found.' }, { status: 404 });
      }
      return NextResponse.json({ success: true, ...detail });
    }
    const q = (sp.get('q') || '').trim();
    const matches = q ? await searchHistoryProducts(q) : [];
    return NextResponse.json({ success: true, matches });
  } catch (error: any) {
    console.error('Product history error:', error?.message || error);
    return NextResponse.json(
      { success: false, error: 'Could not load product history.' },
      { status: 500 }
    );
  }
}
