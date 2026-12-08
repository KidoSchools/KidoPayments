import { z } from 'zod';
import { readJson } from '@/lib/http';
import { api } from '@/server/api';
import { getSettings, rulesInput, scheduleInput, updateRules, updateSchedule } from '@/server/settings';

export const dynamic = 'force-dynamic';

export const GET = api(async () => getSettings());

const input = z.union([z.object({ rules: rulesInput }), z.object({ schedule: scheduleInput })]);

export const PUT = api(async ({ req, actor }) => {
  const body = await readJson(req, input);
  return 'rules' in body ? updateRules(actor, body.rules) : updateSchedule(actor, body.schedule);
});
