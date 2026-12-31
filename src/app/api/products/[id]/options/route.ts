import { NextRequest, NextResponse } from 'next/server';
import { requireStaff } from '@/lib/auth';
import { queryOne } from '@/lib/db';
import { getProductOptions, replaceProductOptions, validateProductOptions } from '@/lib/product-options';
import { logAudit } from '@/lib/audit';
import { revalidateStorefront } from '@/lib/revalidate-storefront';
import { allocateProductMedia } from '@/lib/media';

// Staff-session guard. requireStaff() only returns a user for a valid,
// DB-verified staff token (anonymous and customer sessions get null), so
// this in-route check does not rely on middleware alone.
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 });
  }
  return null;
}

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(req: NextRequest, { params }: RouteContext) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { id } = await params;
    const productId = parseInt(id, 10);
    if (isNaN(productId)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }
    const options = await getProductOptions(productId);
    return NextResponse.json({ success: true, options });
  } catch (error: any) {
    console.error('Get product options error:', error);
    return NextResponse.json({ error: error.message || 'Failed to load options' }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: RouteContext) {
  try {
    const authError = await staffAuthError();
    if (authError) return authError;
    const { id } = await params;
    const productId = parseInt(id, 10);
    if (isNaN(productId)) {
      return NextResponse.json({ error: 'Invalid product ID' }, { status: 400 });
    }
    const product = await queryOne<any>(`SELECT id, name, slug FROM products WHERE id = ?`, [productId]);
    if (!product) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }
    const body = await req.json().catch(() => ({}));
    const validated = validateProductOptions(body?.options);
    if (!validated.ok) {
      return NextResponse.json({ error: validated.error }, { status: 400 });
    }
    await replaceProductOptions(productId, validated.groups);
    // Variation images uploaded in draft mode (or before category/
    // brand were chosen) move into the product folder on save.
    let mediaAllocation: Awaited<ReturnType<typeof allocateProductMedia>> = null;
    let mediaAllocationWarning: string | null = null;
    try {
      mediaAllocation = await allocateProductMedia(
        productId,
        validated.groups.flatMap((group: any) => (group.values || []).map((value: any) => value.image_url))
      );
      if (mediaAllocation?.warnings.length) mediaAllocationWarning = mediaAllocation.warnings.join(' ');
    } catch (allocationError: any) {
      console.error('Allocate product option media error:', allocationError);
      mediaAllocationWarning = allocationError?.message || 'Options saved, but variation images could not be allocated to a folder.';
    }
    try {
      await logAudit({
        module: 'Catalogue',
        action: 'Edit Product Options',
        recordId: productId,
        newData: { name: product.name, optionGroups: validated.groups.length },
      });
    } catch (e) {}
    revalidateStorefront([product.slug]);
    const options = await getProductOptions(productId);
    return NextResponse.json({ success: true, options, mediaAllocation, mediaAllocationWarning });
  } catch (error: any) {
    console.error('Save product options error:', error);
    return NextResponse.json({ error: error.message || 'Failed to save options' }, { status: 500 });
  }
}
