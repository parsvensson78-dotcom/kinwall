// The next bus, train or boat from the family's own stops (Stockholm's SL, departures.ts): every
// screen reads them; picking the stops is for parent devices (a wall's key can't PUT, auth.ts).
import { createRoute, z } from '@hono/zod-openapi';
import { createRouter } from '../router.ts';
import { checkRate } from '../ratelimit.ts';
import { ErrorSchema } from '../schemas.ts';
import { MAX_STOPS, allDepartures, departureChoices, readDepartureStops, saveDepartureStops, searchStops } from '../departures.ts';

export const departuresRoutes = createRouter();
const json = <T extends z.ZodTypeAny>(schema: T) => ({ 'application/json': { schema } });

const FilterSchema = z.object({
  mode: z.string().min(1).max(20).describe('SL transport mode: BUS, TRAIN, METRO, TRAM, SHIP, FERRY'),
  line: z.string().max(20).nullable().describe('For buses and boats, the line (e.g. "584"); null for trains, metro and trams, which go by direction'),
  dir: z.number().int().min(0).max(9).describe("SL's direction code at that stop (1 or 2)"),
}).openapi('DepartureFilter');

const StopSchema = z.object({
  siteId: z.number().int().positive().describe("SL's site id"),
  name: z.string().trim().min(1).max(80).describe('How the family names the stop'),
  filters: z.array(FilterSchema).max(12).describe('What to show from it; empty shows everything'),
  walk: z.number().int().min(0).max(60).optional().describe("Minutes it takes to get to the stop; departures sooner than that aren't shown"),
}).openapi('DepartureStop');

const DepartureSchema = z.object({
  line: z.string(),
  mode: z.string(),
  destination: z.string(),
  at: z.string().describe('When it leaves (UTC): expected when tracked live, else the timetable'),
  scheduled: z.string().describe('The timetable time (UTC)'),
  live: z.boolean().describe('SL tracks the vehicle live'),
  late: z.number().describe('Minutes late (negative: early), when live'),
  cancelled: z.boolean(),
  platform: z.string().nullable(),
  note: z.string().nullable().describe("SL's most important notice for it, if any"),
}).openapi('Departure');

const StopDeparturesSchema = z.object({
  siteId: z.number(),
  name: z.string(),
  walk: z.number().describe('Minutes to get to the stop; departures sooner than that are left out'),
  departures: z.array(DepartureSchema),
  error: z.boolean().optional().describe("SL didn't answer just now"),
}).openapi('StopDepartures');

const ChoiceSchema = FilterSchema.extend({ lines: z.array(z.string()), towards: z.array(z.string()) }).openapi('DepartureChoice');

departuresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/departures',
    tags: ['Departures'],
    summary: "The next departures from the family's stops (SL, cached 30 seconds)",
    description: 'Every screen may read it. Empty until a grown-up picks stops. Polling: no more often than every 30 seconds.',
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(z.array(StopDeparturesSchema)) } },
  }),
  async (c) => c.json(await allDepartures(c.env.DB), 200),
);

departuresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/departures/stops',
    tags: ['Departures'],
    summary: "The family's stops and what to show from each",
    security: [{ Bearer: [] }],
    responses: { 200: { description: 'ok', content: json(z.array(StopSchema)) } },
  }),
  async (c) => c.json(await readDepartureStops(c.env.DB), 200),
);

departuresRoutes.openapi(
  createRoute({
    method: 'put',
    path: '/api/departures/stops',
    tags: ['Departures'],
    summary: "Save the family's stops (parent devices), in the order they show",
    security: [{ Bearer: [] }],
    request: { body: { content: json(z.array(StopSchema).max(MAX_STOPS)) } },
    responses: { 200: { description: 'ok', content: json(z.array(StopSchema)) } },
  }),
  async (c) => {
    const stops = c.req.valid('json');
    await saveDepartureStops(c.env.DB, stops);
    return c.json(stops, 200);
  },
);

departuresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/departures/search',
    tags: ['Departures'],
    summary: "Find an SL stop by name (SL's own stop list, fetched by the server)",
    security: [{ Bearer: [] }],
    request: { query: z.object({ q: z.string().trim().min(2).max(80) }) },
    responses: {
      200: { description: 'ok', content: json(z.array(z.object({ siteId: z.number(), name: z.string(), also: z.string().nullable() }))) },
      429: { description: 'too many searches', content: json(ErrorSchema) },
      502: { description: "SL didn't answer", content: json(ErrorSchema) },
    },
  }),
  async (c) => {
    if (!(await checkRate(c.env.DB, 'departures-search', 30, 60_000))) return c.json({ error: 'Too many searches - try again in a minute' }, 429);
    try {
      return c.json(await searchStops(c.req.valid('query').q), 200);
    } catch (err) {
      console.warn('departures search:', err instanceof Error ? err.message : err);
      return c.json({ error: "SL didn't answer. Try again in a moment." }, 502);
    }
  },
);

departuresRoutes.openapi(
  createRoute({
    method: 'get',
    path: '/api/departures/choices/{siteId}',
    tags: ['Departures'],
    summary: 'What leaves a stop in the next two hours, by line and direction, for picking what to show',
    security: [{ Bearer: [] }],
    request: { params: z.object({ siteId: z.coerce.number().int().positive() }) },
    responses: {
      200: { description: 'ok', content: json(z.array(ChoiceSchema)) },
      502: { description: "SL didn't answer", content: json(ErrorSchema) },
    },
  }),
  async (c) => {
    try {
      return c.json(await departureChoices(c.req.valid('param').siteId), 200);
    } catch (err) {
      console.warn('departures choices:', err instanceof Error ? err.message : err);
      return c.json({ error: "SL didn't answer. Try again in a moment." }, 502);
    }
  },
);
