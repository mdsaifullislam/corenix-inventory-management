import { NextRequest, NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import { canManageQuickExplore, getCurrentUser } from '@/lib/auth';
import { logAudit } from '@/lib/audit';
import {
  defaultQuickExploreCards,
  getQuickExplore,
  QUICK_EXPLORE_SCRIPT_COMMAND,
  saveQuickExplore,
} from '@/lib/quick-explore';
import {
  normalizeQuickExploreCard,
  normalizeQuickExploreSection,
  validateQuickExplore,
  type QuickExploreCard,
} from '@/lib/quick-explore-shared';

export const dynamic = 'force-dynamic';

async function authorize() {
  const user = await getCurrentUser();
  if (!user) {
    return {
      user: null,
      error: NextResponse.json({ success: false, error: 'Unauthorized' }, { status: 401 }),
    };
  }
  if (!canManageQuickExplore(user)) {
    return {
      user,
      error: NextResponse.json(
        {
          success: false,
          error:
            'Only Admin / Super Admin, or a role given Quick Explore menu access, can change this section.',
        },
        { status: 403 }
      ),
    };
  }
  return { user, error: null };
}

function failure(error: any) {
  console.error('Quick Explore error:', error);
  return NextResponse.json(
    {
      success: false,
      error:
        error?.message ||
        `Quick Explore could not be loaded. If the tables are missing, run ${QUICK_EXPLORE_SCRIPT_COMMAND} as postgres, then restart.`,
      hint: `If this is a table permission error, run ${QUICK_EXPLORE_SCRIPT_COMMAND} as postgres, then restart.`,
    },
    { status: 500 }
  );
}

export async function GET() {
  const { error } = await authorize();
  if (error) return error;
  try {
    const data = await getQuickExplore({ throwOnError: true });
    return NextResponse.json({ success: true, ...data });
  } catch (err) {
    return failure(err);
  }
}

export async function PUT(req: NextRequest) {
  const { error } = await authorize();
  if (error) return error;
  try {
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return NextResponse.json({ success: false, error: 'Invalid Quick Explore data.' }, { status: 400 });
    }

    let cards: QuickExploreCard[];
    if (body.resetDefaults === true) {
      cards = await defaultQuickExploreCards();
    } else {
      if (!Array.isArray(body.cards)) {
        return NextResponse.json({ success: false, error: 'Cards must be a list.' }, { status: 400 });
      }
      cards = body.cards.map((card: any, index: number) =>
        normalizeQuickExploreCard({ ...card, orderIndex: index }, index)
      );
    }
    const section = normalizeQuickExploreSection(body.section);
    const validationError = validateQuickExplore(section, cards);
    if (validationError) {
      return NextResponse.json({ success: false, error: validationError }, { status: 400 });
    }

    const data = await saveQuickExplore(section, cards);
    await logAudit({
      module: 'quick_explore',
      action: body.resetDefaults ? 'reset_quick_explore_defaults' : 'update_quick_explore',
      newData: {
        enabled: section.enabled,
        heading: section.heading,
        layout: section.layout,
        cards: cards.map((card) => ({
          title: card.title,
          linkUrl: card.linkUrl,
          isActive: card.isActive,
          size: card.size,
        })),
      },
    });
    revalidatePath('/', 'page');
    return NextResponse.json({
      success: true,
      message: body.resetDefaults
        ? 'Quick Explore defaults restored from your categories.'
        : 'Quick Explore saved.',
      ...data,
    });
  } catch (err) {
    return failure(err);
  }
}
