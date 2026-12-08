import { jsonBody } from '@/lib/http';
import { api } from '@/server/api';
import { savePerson, type PersonInput } from '@/server/users';

export const dynamic = 'force-dynamic';

export const PUT = api<{ id: string }>(async ({ req, actor, params }) => savePerson(actor, await jsonBody<PersonInput>(req), params.id));
