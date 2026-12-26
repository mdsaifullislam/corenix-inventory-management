import { query, queryOne } from '@/lib/db';
import { normalizeSpecPayload } from '@/lib/product-specs-shared';

/**
 * Persist a product's specifications with one attribute identity rule:
 * explicit attribute_id (verified to exist) -> attribute with code = the
 * spec key -> existing attribute with the same name (case-insensitive) ->
 * create (name = label, code = key). The name lookup is what stops
 * duplicate attributes when the DB already holds e.g. "CPU Socket" under
 * a legacy code. Payload rows are deduped by key before saving, so one
 * product never gets two rows for the same specification.
 */
export async function saveProductSpecs(productId: number, specs: unknown): Promise<void> {
  for (const spec of normalizeSpecPayload(specs)) {
    let attrId: number | undefined;

    if (spec.attribute_id) {
      const existing = await queryOne<any>(
        `SELECT id FROM attributes WHERE id = ? LIMIT 1`,
        [spec.attribute_id]
      );
      if (existing) attrId = Number(existing.id);
    }

    if (!attrId) {
      const byCode = await queryOne<any>(
        `SELECT id FROM attributes WHERE code = ? LIMIT 1`,
        [spec.key.slice(0, 48)]
      );
      if (byCode) attrId = Number(byCode.id);
    }

    if (!attrId && spec.label) {
      const byName = await queryOne<any>(
        `SELECT id FROM attributes WHERE lower(name) = lower(?) ORDER BY id ASC LIMIT 1`,
        [spec.label]
      );
      if (byName) attrId = Number(byName.id);
    }

    if (!attrId && spec.label) {
      try {
        const res = await query<any>(
          `INSERT INTO attributes (name, code) VALUES (?, ?)`,
          [spec.label, spec.key.slice(0, 48)]
        );
        attrId = Number((res as any).insertId);
      } catch {
        // Unique-code race or a legacy duplicate: re-resolve by code/name
        // instead of attaching the value to an arbitrary attribute.
        const retry =
          (await queryOne<any>(`SELECT id FROM attributes WHERE code = ? LIMIT 1`, [
            spec.key.slice(0, 48),
          ])) ||
          (await queryOne<any>(
            `SELECT id FROM attributes WHERE lower(name) = lower(?) ORDER BY id ASC LIMIT 1`,
            [spec.label]
          ));
        if (retry) attrId = Number(retry.id);
      }
    }

    if (attrId) {
      await query(
        `INSERT INTO product_specifications (product_id, attribute_id, attribute_value, custom_label)
         VALUES (?, ?, ?, ?)`,
        [productId, attrId, spec.value, spec.label || null]
      );
    }
  }
}
