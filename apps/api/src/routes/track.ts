/**
 * `POST /track` — de app stuurt gebundeld wat er gebeurde: welke schermen
 * iemand opende en een paar acties. Gelezen op /admin/insights.
 *
 * Iedereen heeft een sessie (anoniem-eerst), dus user_id is er bijna
 * altijd; zonder sessie slaan we de events toch op, zonder gebruiker.
 * Wat er binnenkomt is onbetrouwbare invoer: vaste lengtes, maximaal 50
 * per keer, props alleen platte waarden.
 */
import { Hono } from 'hono';
import { z } from 'zod';

import { auth } from '../auth.js';
import { db, schema } from '../db/index.js';

const MAX_AGE_MS = 24 * 60 * 60 * 1000;

const Body = z.object({
  events: z
    .array(
      z.object({
        name: z.string().regex(/^[a-z][a-z0-9_.:-]{0,63}$/),
        props: z
          .record(z.string().max(32), z.union([z.string().max(200), z.number(), z.boolean()]))
          .refine((p) => Object.keys(p).length <= 10)
          .optional(),
        at: z.string().datetime().optional(),
      })
    )
    .min(1)
    .max(50),
});

export const trackRoute = new Hono();

trackRoute.post('/', async (c) => {
  const parsed = Body.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'invalid' }, 400);

  const session = await auth.api.getSession({ headers: c.req.raw.headers });
  const userId = session?.user.id ?? null;
  const now = Date.now();

  await db.insert(schema.appEvents).values(
    parsed.data.events.map((e) => {
      // Tijd van het toestel, mits geloofwaardig: een wachtrij die pas na
      // een herstart verstuurd wordt mag z'n eigen tijd houden.
      const at = e.at ? Date.parse(e.at) : now;
      const ok = at <= now + 60_000 && now - at <= MAX_AGE_MS;
      return { userId, name: e.name, props: e.props ?? null, createdAt: new Date(ok ? at : now) };
    })
  );
  return c.json({ ok: true });
});
