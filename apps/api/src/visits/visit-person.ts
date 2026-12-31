import type { Visit, Visitor } from '@prisma/client';

type VisitWithVisitor = Pick<Visit, 'status' | 'type' | 'invitedName'> & {
  visitor: Pick<Visitor, 'name' | 'company' | 'photoKey'>;
};

/**
 * Who a visit is for, on every screen. Two kinds of visit carry their own name instead of the visitor record's:
 * an invite nobody has registered on yet, and a regular party's short QR check-in. In both the number is unproven,
 * so the name and photo saved for that number must not be shown: anyone could type it.
 */
export function visitPerson(v: VisitWithVisitor): { name: string; company: string | null; photoKey: string | null } {
  const ownName = v.status === 'INVITED' || (v.type === 'SELF' && v.invitedName !== null);
  if (ownName) return { name: v.invitedName ?? v.visitor.name, company: null, photoKey: null };
  return { name: v.visitor.name, company: v.visitor.company, photoKey: v.visitor.photoKey };
}
