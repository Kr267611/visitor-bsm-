import { Body, Controller, Delete, Get, HttpCode, Inject, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { z } from 'zod';
import { RequireModule } from '../auth/permissions';
import { audit } from '../audit/audit.service';
import { ApiException } from '../common/api-exception';
import { parseBody } from '../common/parse';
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
const partyBody = z.object({ name, marka });
const importBody = z.object({ rows: z.array(partyBody).min(1).max(PARTY_IMPORT_MAX_ROWS) });

/** One party per name in any capitals and spacing. */
export const partyKey = (n: string) => n.trim().replace(/\s+/g, ' ').toLowerCase();

const PUBLIC_FIELDS = { id: true, name: true, marka: true } as const;

const duplicate = () => new ApiException(422, 'VALIDATION_FAILED', 'A party with this name is already in the list.');

@RequireModule('parties')
@Controller('admin/parties')
export class PartiesController {
  constructor(@Inject(TENANT_PRISMA) private readonly db: TenantPrismaClient) {}

  @Get()
  list(@Query('q') q = '') {
    const text = q.trim().slice(0, 60);
    return this.db.party.findMany({
      where: text
        ? { OR: [{ name: { contains: text, mode: 'insensitive' } }, { marka: { contains: text, mode: 'insensitive' } }] }
        : {},
      select: PUBLIC_FIELDS,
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
          data: { businessId: tenantId(), name: data.name, nameKey: partyKey(data.name), marka: data.marka },
          select: PUBLIC_FIELDS,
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
    const before = await this.db.party.findUnique({ where: { id }, select: PUBLIC_FIELDS });
    if (!before) throw notFound();
    try {
      return await this.db.$transaction(async (tx) => {
        const after = await tx.party.update({
          where: { id },
          data: { name: data.name, nameKey: partyKey(data.name), marka: data.marka },
          select: PUBLIC_FIELDS,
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
    const before = await this.db.party.findUnique({ where: { id }, select: PUBLIC_FIELDS });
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
    const wanted = new Map<string, { name: string; marka: string | null }>();
    for (const r of rows) {
      const key = partyKey(r.name);
      const first = wanted.get(key);
      wanted.set(key, { name: first?.name ?? r.name.trim(), marka: r.marka });
    }
    const businessId = tenantId();
    return this.db.$transaction(
      async (tx) => {
        const existing = await tx.party.findMany({
          where: { nameKey: { in: [...wanted.keys()] } },
          select: { id: true, nameKey: true, marka: true },
        });
        const byKey = new Map(existing.map((p) => [p.nameKey, p]));
        const fresh = [...wanted].filter(([key]) => !byKey.has(key));
        const changed = existing.filter((p) => p.marka !== wanted.get(p.nameKey)!.marka);
        if (fresh.length) {
          await tx.party.createMany({
            data: fresh.map(([key, p]) => ({ businessId, name: p.name, nameKey: key, marka: p.marka })),
          });
        }
        for (const p of changed) {
          await tx.party.update({ where: { id: p.id }, data: { marka: wanted.get(p.nameKey)!.marka } });
        }
        const result = { added: fresh.length, updated: changed.length };
        await audit(tx, { entity: 'party', entityId: businessId, action: 'import', after: result });
        return result;
      },
      { timeout: 60_000 },
    );
  }
}
