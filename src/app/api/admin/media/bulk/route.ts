import { NextRequest } from 'next/server';
import { runBulk } from './_bulk';

export const dynamic = 'force-dynamic';

// POST /api/admin/media/bulk {ids: [...], action, ...}
//   delete | permanent_delete | restore | move {folder_id|folder_path} |
//   optimize | alt {alt_text|alt_texts} | associate {product_id, ...} |
//   download (URL manifest — no zip lib in deps)
export async function POST(req: NextRequest) {
  return runBulk(req);
}

export async function PATCH(req: NextRequest) {
  return runBulk(req);
}
