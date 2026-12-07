import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { normalizeIndianPhone } from '@visitor/shared';
import { z } from 'zod';
import { RequireModule } from '../auth/permissions';
import { audit } from '../audit/audit.service';
import { ApiException } from '../common/api-exception';
import { parseBody, requirePhone } from '../common/parse';
import { isUniqueViolation, notFound } from '../common/records';
import { tenantId } from '../tenancy/request-context';
import { TENANT_PRISMA, TenantPrismaClient } from '../tenancy/tenant-prisma';

export const PARTY_IMPORT_MAX_ROWS = 10_000;

const name = z.string().trim().min(1, 'Please write the party name.').max(150);
const marka = z
  .string()
  .trim()
  .max(150)
  .optional()
  .nullable()
  .transform((m) => m || null);
/** Typed in the panel: left out keeps the saved number; empty clears it; a wrong number is refused (see requirePhone). */
const mobile = z
  .string()
  .trim()
  .max(30)
  .optional()
  .nullable()
  .transform((m) => (m === undefined ? undefined : m ? requirePhone(m) : null));
const partyBody = z.object({ name, marka, mobile });
/** From the ERP file: a missing or unusable number (the ERP often has "0") is left out, keeping any saved number. */
const importRow = z.object({
  name,
  marka,
  mobile: z
    .string()
    .max(30)
    .optional()
    .nullable()
    .transform((m) => (m ? (normalizeIndianPhone(m) ?? undefined) : undefined)),
});
const importBody = z.object({ rows: z.array(importRow).min(1).max(PARTY_IMPORT_MAX_ROWS) });

/** One party per name in any capitals and spacing. */
export const partyKey = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();

/** What staff see. The public form gets only id, name and marka (see the self check-in service). */
const FIELDS = { id: true, name: true, marka: true, mobile: true } as const;

const duplicate = () => new ApiException(422, 'VALIDATION_FAILED', 'A party with this name is already in the list.');

@RequireModule('parties')
@Controller('admin/parties')
export class PartiesController {
  constructor(@Inject(TENANT_PRISMA) private readonly db: TenantPrismaClient) {}

  @Get()
  list(@Query('q') q = '') {
    const text = q.trim().slice(0, 60);
    const digits = text.replace(/\s/g, '');
    return this.db.party.findMany({
      where: text
        ? {
            OR: [
              { name: { contains: text, mode: 'insensitive' } },
              { marka: { contains: text, mode: 'insensitive' } },
              // Staff can find a party by part of its mobile number.
              ...(/^\d{3,}$/.test(digits) ? [{ mobile: { contains: digits } }] : []),
            ],
          }
        : {},
      select: FIELDS,
      orderBy: { nameKey: 'asc' },
      take: 200,
    });
  }

  @Post()
  async create(@Body() body: unknown) {
    const data = parseBody(partyBody, body);
    try {
      return await this.db.$transaction(async (tx) => {
        const row = await tx.party.create({
          data: { businessId: tenantId(), name: data.name, nameKey: partyKey(data.name), marka: data.marka, mobile: data.mobile },
          select: FIELDS,
        });
        await audit(tx, { entity: 'party', entityId: row.id, action: 'create', after: row });
        return row;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw duplicate();
      throw e;
    }
  }

  @Patch(':id')
  async update(@Param('id', ParseUUIDPipe) id: string, @Body() body: unknown) {
    const data = parseBody(partyBody, body);
    const before = await this.db.party.findUnique({ where: { id }, select: FIELDS });
    if (!before) throw notFound();
    try {
      return await this.db.$transaction(async (tx) => {
        const after = await tx.party.update({
          where: { id },
          data: { name: data.name, nameKey: partyKey(data.name), marka: data.marka, mobile: data.mobile },
          select: FIELDS,
        });
        await audit(tx, { entity: 'party', entityId: id, action: 'update', before, after });
        return after;
      });
    } catch (e) {
      if (isUniqueViolation(e)) throw duplicate();
      throw e;
    }
  }

  /** Past visits keep their record; they just lose the link to the party. */
  @Delete(':id')
  @HttpCode(204)
  async remove(@Param('id', ParseUUIDPipe) id: string) {
    const before = await this.db.party.findUnique({ where: { id }, select: FIELDS });
    if (!before) throw notFound();
    await this.db.$transaction(async (tx) => {
      await tx.party.delete({ where: { id } });
      await audit(tx, { entity: 'party', entityId: id, action: 'delete', before });
    });
  }

  /**
   * The ERP list: new names are added, names already there get the file's marka. Nothing is deleted.
   * The same name twice in one file counts once, with the last marka.
   */
  @Post('import')
  @HttpCode(200)
  async import(@Body() body: unknown) {
    const { rows } = parseBody(importBody, body);
    const wanted = new Map<string, { name: string; marka: string | null; mobile?: string }>();
    for (const r of rows) {
      const key = partyKey(r.name);
      const first = wanted.get(key);
      wanted.set(key, { name: first?.name ?? r.name.trim(), marka: r.marka, mobile: r.mobile ?? first?.mobile });
    }
    const businessId = tenantId();
    return this.db.$transaction(
      async (tx) => {
        const existing = await tx.party.findMany({
          where: { nameKey: { in: [...wanted.keys()] } },
          select: { id: true, nameKey: true, marka: true, mobile: true },
        });
        const byKey = new Map(existing.map((p) => [p.nameKey, p]));
        const fresh = [...wanted].filter(([key]) => !byKey.has(key));
        const changes = (p: (typeof existing)[number]) => {
          const w = wanted.get(p.nameKey)!;
          return { marka: w.marka, ...(w.mobile && w.mobile !== p.mobile ? { mobile: w.mobile } : {}) };
        };
        const changed = existing.filter((p) => {
          const c = changes(p);
          return c.marka !== p.marka || 'mobile' in c;
        });
        if (fresh.length) {
          await tx.party.createMany({
            data: fresh.map(([key, p]) => ({ businessId, name: p.name, nameKey: key, marka: p.marka, mobile: p.mobile ?? null })),
          });
        }
        for (const p of changed) {
          await tx.party.update({ where: { id: p.id }, data: changes(p) });
        }
        const result = { added: fresh.length, updated: changed.length };
        await audit(tx, { entity: 'party', entityId: businessId, action: 'import', after: result });
        return result;
      },
      { timeout: 60_000 },
    );
  }
}
