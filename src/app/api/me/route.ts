import { api } from '@/server/api';

export const dynamic = 'force-dynamic';

export const GET = api(async ({ actor }) => ({ id: actor.id, name: actor.name, email: actor.email, roles: actor.roles }));
