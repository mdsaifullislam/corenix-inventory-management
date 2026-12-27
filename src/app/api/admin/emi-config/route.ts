import { NextRequest, NextResponse } from 'next/server';
import { guardFeatureApi } from '@/lib/feature-guard';
import { revalidatePath } from 'next/cache';
import { requireStaff } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import { getEmiConfig, saveEmiConfig } from '@/lib/emi-config';

export const dynamic = 'force-dynamic';

// Staff-session guard (in-route, not middleware-only — same pattern as
// the other admin routes after the security-gate fix).
async function staffAuthError(): Promise<NextResponse | null> {
  const user = await requireStaff();
  if (!user) {
    return NextResponse.json(
      { success: false, error: 'Unauthorized: staff sign-in required.' },
      { status: 401 }
    );
  }
  return null;
}

/** Full config for the admin editor, including disabled banks. */
export async function GET() {
  const featureBlocked = await guardFeatureApi('emi');
  if (featureBlocked) return featureBlocked;
  const authError = await staffAuthError();
  if (authError) return authError;
  return NextResponse.json({ success: true, config: await getEmiConfig() });
}

export async function PUT(req: NextRequest) {
  const featureBlocked = await guardFeatureApi('emi');
  if (featureBlocked) return featureBlocked;
  const authError = await staffAuthError();
  if (authError) return authError;
  try {
    const body = await req.json().catch(() => null);
    const config = await saveEmiConfig(body?.config ?? body);
    await logAudit({
      module: 'emi_calculator',
      action: 'update_emi_config',
      newData: {
        enabled: config.settings.enabled,
        minPrice: config.settings.minPrice,
        banks: config.banks.map((b) => `${b.id}${b.enabled ? '' : ' (off)'}`),
      },
    });
    revalidatePath('/emi-calculator');
    return NextResponse.json({ success: true, config });
  } catch (error: any) {
    const message = error?.message || 'Could not save EMI settings.';
    // Validation errors are the admin's input; DB errors are ours.
    const isValidation = /must|required|Enable at least|may only/.test(message);
    return NextResponse.json(
      { success: false, error: message },
      { status: isValidation ? 400 : 500 }
    );
  }
}
